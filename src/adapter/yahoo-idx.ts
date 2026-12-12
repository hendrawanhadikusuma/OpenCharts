import type { Candle, Symbol } from "../services/schemas.ts";
import type {
  CandleRequest,
  ConnectionState,
  MarketEvent,
  OpenChartsAdapter,
  Quote,
  Unsubscribe,
} from "./types.ts";

export interface YahooIdxAdapterOptions {
  /** Same-origin Worker route by default. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  quotePollMs?: number;
}

type QuoteRow = { symbol: string; price: number; timestamp: number };

function endpoint(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

async function readJson<T>(fetchImpl: typeof fetch, url: string): Promise<T> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`Yahoo IDX request failed (${response.status})`);
  return (await response.json()) as T;
}

function toCandle(value: Partial<Candle>): Candle | null {
  if (
    typeof value.time !== "number" ||
    typeof value.open !== "number" ||
    typeof value.high !== "number" ||
    typeof value.low !== "number" ||
    typeof value.close !== "number"
  ) {
    return null;
  }
  return {
    time: value.time,
    open: value.open,
    high: value.high,
    low: value.low,
    close: value.close,
    volume: typeof value.volume === "number" ? value.volume : 0,
  };
}

export function createYahooIdxAdapter(options: YahooIdxAdapterOptions = {}): OpenChartsAdapter {
  const baseUrl = options.baseUrl ?? "/api";
  const fetchImpl = options.fetchImpl ?? fetch;
  const quotePollMs = Math.max(15_000, options.quotePollMs ?? 60_000);
  const subscribers = new Set<(event: MarketEvent) => void>();
  let interestedSymbols: string[] = [];
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let connectionState: ConnectionState = "disconnected";
  const stateListeners = new Set<(state: ConnectionState) => void>();

  const setState = (state: ConnectionState) => {
    connectionState = state;
    for (const listener of stateListeners) listener(state);
  };

  const pollQuotes = async () => {
    if (interestedSymbols.length === 0 || subscribers.size === 0) return;
    try {
      const query = encodeURIComponent(interestedSymbols.slice(0, 50).join(","));
      const payload = await readJson<{ quotes?: QuoteRow[] }>(
        fetchImpl,
        endpoint(baseUrl, `/yahoo/quotes?symbols=${query}`),
      );
      for (const quote of payload.quotes ?? []) {
        if (!Number.isFinite(quote.price)) continue;
        for (const subscriber of subscribers) {
          subscriber({
            type: "tick",
            symbol: quote.symbol,
            bid: quote.price,
            ask: quote.price,
            timestamp: quote.timestamp,
          });
        }
      }
      setState("connected");
    } catch {
      setState("reconnecting");
    }
  };

  const startPolling = () => {
    if (pollTimer !== null) return;
    void pollQuotes();
    pollTimer = setInterval(() => void pollQuotes(), quotePollMs);
  };

  const stopPolling = () => {
    if (pollTimer === null) return;
    clearInterval(pollTimer);
    pollTimer = null;
  };

  const marketData = {
    getSymbols: async (): Promise<Symbol[]> => {
      const payload = await readJson<{ symbols?: Symbol[] }>(fetchImpl, endpoint(baseUrl, "/idx/symbols"));
      return (payload.symbols ?? []).filter((symbol) => symbol.isActive);
    },

    getCandles: async (request: CandleRequest): Promise<Candle[]> => {
      const supported = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w", "1mo"];
      if (!supported.includes(request.timeframe)) throw new Error("Unsupported Yahoo timeframe");
      const params = new URLSearchParams({
        limit: String(Math.min(Math.max(request.limit ?? 500, 1), 2_000)),
        timeframe: request.timeframe,
      });
      if (request.fromMs != null) params.set("fromMs", String(request.fromMs));
      if (request.toMs != null) params.set("toMs", String(request.toMs));
      const payload = await readJson<{ candles?: Array<Partial<Candle>> }>(
        fetchImpl,
        endpoint(baseUrl, `/yahoo/candles/${encodeURIComponent(request.symbol)}?${params}`),
      );
      return (payload.candles ?? []).map(toCandle).filter((candle): candle is Candle => candle !== null);
    },

    getQuote: async (symbol: string): Promise<Quote | null> => {
      const payload = await readJson<{ quotes?: QuoteRow[] }>(
        fetchImpl,
        endpoint(baseUrl, `/yahoo/quotes?symbols=${encodeURIComponent(symbol)}`),
      );
      const quote = payload.quotes?.find((row) => row.symbol === symbol);
      return quote
        ? { symbol, bid: quote.price, ask: quote.price, timestamp: quote.timestamp }
        : null;
    },

    subscribe: (handler: (event: MarketEvent) => void): Unsubscribe => {
      subscribers.add(handler);
      startPolling();
      return () => {
        subscribers.delete(handler);
        if (subscribers.size === 0) stopPolling();
      };
    },

    connect: () => {
      setState("connecting");
      startPolling();
    },

    disconnect: () => {
      stopPolling();
      setState("disconnected");
    },

    setSymbolInterest: (symbols: string[]) => {
      interestedSymbols = [...new Set(symbols)].filter(Boolean);
      if (interestedSymbols.length > 0) void pollQuotes();
    },

    onConnectionChange: (handler: (state: ConnectionState) => void): Unsubscribe => {
      stateListeners.add(handler);
      handler(connectionState);
      return () => stateListeners.delete(handler);
    },

    getConnectionState: () => connectionState,
  };

  return { name: "yahoo-idx", marketData };
}
