import type { Candle, Symbol } from "../services/schemas.ts";
import type {
  CandleRequest,
  ConnectionState,
  MarketEvent,
  OpenChartsAdapter,
  Quote,
  Unsubscribe,
} from "./types.ts";

export interface OandaAdapterOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

type OandaQuote = { symbol: string; bid: number; ask: number; timestamp: number };

const granularity: Record<string, string> = {
  "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1",
  "4h": "H4", "1d": "D", "1w": "W", "1mo": "M",
};

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

async function readJson<T>(fetchImpl: typeof fetch, url: string): Promise<T> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`OANDA proxy request failed (${response.status})`);
  return (await response.json()) as T;
}

function parseStreamLine(line: string): OandaQuote | null {
  if (!line) return null;
  try {
    const value = JSON.parse(line) as {
      type?: string;
      instrument?: string;
      bids?: Array<{ price?: string }>;
      asks?: Array<{ price?: string }>;
      time?: string;
    };
    if (value.type !== "PRICE") return null;
    const bid = Number(value.bids?.[0]?.price);
    const ask = Number(value.asks?.[0]?.price);
    if (!value.instrument || !Number.isFinite(bid) || !Number.isFinite(ask)) return null;
    return { symbol: value.instrument, bid, ask, timestamp: Date.parse(value.time || "") };
  } catch {
    return null;
  }
}

export function createOandaAdapter(options: OandaAdapterOptions = {}): OpenChartsAdapter {
  const baseUrl = options.baseUrl ?? "/api";
  const fetchImpl = options.fetchImpl ?? fetch;
  const subscribers = new Set<(event: MarketEvent) => void>();
  const stateListeners = new Set<(state: ConnectionState) => void>();
  let interestedSymbols: string[] = [];
  let streamAbort: AbortController | null = null;
  let streamTask: Promise<void> | null = null;
  let reconnectDelay = 2_000;
  let state: ConnectionState = "disconnected";

  const setState = (next: ConnectionState) => {
    state = next;
    for (const listener of stateListeners) listener(next);
  };

  const stopStream = () => {
    streamAbort?.abort();
    streamAbort = null;
    streamTask = null;
  };

  const startStream = () => {
    if (streamTask || interestedSymbols.length === 0 || subscribers.size === 0) return;
    const controller = new AbortController();
    streamAbort = controller;
    streamTask = (async () => {
      try {
        setState("connecting");
        const symbols = encodeURIComponent(interestedSymbols.slice(0, 50).join(","));
        const response = await fetchImpl(endpoint(baseUrl, `/oanda/pricing/stream?instruments=${symbols}`), {
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error(`OANDA stream failed (${response.status})`);
        setState("connected");
        reconnectDelay = 2_000;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            const quote = parseStreamLine(line.trim());
            if (!quote) continue;
            for (const subscriber of subscribers) subscriber({ type: "tick", ...quote });
          }
        }
      } catch {
        if (!controller.signal.aborted) setState("reconnecting");
      } finally {
        streamTask = null;
        if (!controller.signal.aborted && subscribers.size > 0) {
          const delay = reconnectDelay;
          reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
          setTimeout(startStream, delay);
        }
      }
    })();
  };

  const marketData = {
    getSymbols: async (): Promise<Symbol[]> => {
      const payload = await readJson<{ symbols?: Symbol[] }>(fetchImpl, endpoint(baseUrl, "/oanda/instruments"));
      return (payload.symbols ?? []).filter((symbol) => symbol.isActive);
    },

    getCandles: async (request: CandleRequest): Promise<Candle[]> => {
      const value = granularity[request.timeframe];
      if (!value) throw new Error(`Unsupported OANDA timeframe: ${request.timeframe}`);
      const params = new URLSearchParams({ timeframe: request.timeframe, limit: String(Math.min(request.limit ?? 500, 5_000)) });
      const payload = await readJson<{ candles?: Candle[] }>(fetchImpl, endpoint(baseUrl, `/oanda/candles/${encodeURIComponent(request.symbol)}?${params}`));
      return payload.candles ?? [];
    },

    getQuote: async (symbol: string): Promise<Quote | null> => {
      const payload = await readJson<{ quotes?: OandaQuote[] }>(fetchImpl, endpoint(baseUrl, `/oanda/pricing?instruments=${encodeURIComponent(symbol)}`));
      const quote = payload.quotes?.[0];
      return quote ? { symbol, bid: quote.bid, ask: quote.ask, timestamp: quote.timestamp } : null;
    },

    subscribe: (handler: (event: MarketEvent) => void): Unsubscribe => {
      subscribers.add(handler);
      startStream();
      return () => {
        subscribers.delete(handler);
        if (subscribers.size === 0) stopStream();
      };
    },

    connect: () => startStream(),
    disconnect: () => {
      stopStream();
      setState("disconnected");
    },
    setSymbolInterest: (symbols: string[]) => {
      interestedSymbols = [...new Set(symbols)].filter((symbol) => /^[A-Z]{3}_[A-Z]{3}$/.test(symbol));
      stopStream();
      startStream();
    },
    onConnectionChange: (handler: (next: ConnectionState) => void): Unsubscribe => {
      stateListeners.add(handler);
      handler(state);
      return () => stateListeners.delete(handler);
    },
    getConnectionState: () => state,
  };

  return { name: "oanda-practice", marketData };
}
