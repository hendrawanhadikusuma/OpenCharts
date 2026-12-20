import type { Candle, Symbol } from "../services/schemas.ts";
import type {
  CandleRequest,
  ConnectionState,
  MarketEvent,
  OpenChartsAdapter,
  Quote,
  Unsubscribe,
} from "./types.ts";
import {
  isForexSymbolName,
  normalizeForexSymbol,
  FOREX_SYMBOLS,
} from "./forex-symbols.ts";

const TIMEFRAME_INTERVAL: Record<string, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "30m": "30",
  "1h": "60",
  "4h": "240",
  "1d": "1D",
  "1w": "1W",
  "1mo": "1M",
};

type TradingViewMessage = { m?: string; p?: unknown[] };
type BarRow = { v?: unknown[] };
type SeriesPayload = { s?: BarRow[] };
type QuotePayload = { n?: string; v?: Record<string, unknown> };

export interface TradingViewAdapterOptions {
  symbols?: string[];
  websocketUrl?: string;
  websocketFactory?: (url: string) => WebSocket;
}

export function encodeTradingViewFrame(payload: string): string {
  return `~m~${new TextEncoder().encode(payload).length}~m~${payload}`;
}

export class TradingViewFrameDecoder {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk;
    const payloads: string[] = [];
    while (this.buffer.startsWith("~m~")) {
      const separator = this.buffer.indexOf("~m~", 3);
      if (separator < 0) break;
      const length = Number(this.buffer.slice(3, separator));
      if (!Number.isInteger(length) || length < 0) {
        this.buffer = "";
        break;
      }
      const start = separator + 3;
      if (new TextEncoder().encode(this.buffer.slice(start)).length < length) break;
      let end = start;
      let bytes = 0;
      while (end < this.buffer.length && bytes < length) {
        const codePoint = this.buffer.codePointAt(end);
        if (codePoint == null) break;
        const character = String.fromCodePoint(codePoint);
        bytes += new TextEncoder().encode(character).length;
        end += character.length;
      }
      if (bytes !== length) break;
      payloads.push(this.buffer.slice(start, end));
      this.buffer = this.buffer.slice(end);
    }
    return payloads;
  }
}

function id(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 14)}`;
}

function defaultWebsocketUrl(): string {
  const date = new Date().toISOString().slice(0, 10);
  if (typeof window !== "undefined" && window.location.host) {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/api/tradingview/ws?from=www.tradingview.com/chart/&date=${date}`;
  }
  return `wss://data.tradingview.com/socket.io/websocket?from=www.tradingview.com/chart/&date=${date}`;
}

function tvSymbol(symbol: string): string {
  const value = symbol.trim().toUpperCase();
  if (value.includes(":")) return value;
  return `FX_IDC:${normalizeForexSymbol(value).replace("_", "")}`;
}

function displayName(symbol: string): string {
  const value = normalizeForexSymbol(symbol).replaceAll("_", "");
  return value.length === 6 ? `${value.slice(0, 3)}/${value.slice(3)}` : symbol;
}

function toTimestampMs(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return Date.now();
  return number < 10_000_000_000 ? number * 1_000 : number;
}

function toBar(row: BarRow): Candle | null {
  const values = row.v;
  if (!values || values.length < 5) return null;
  const time = Number(values[0]);
  const open = Number(values[1]);
  const high = Number(values[2]);
  const low = Number(values[3]);
  const close = Number(values[4]);
  const volume = Number(values[5]);
  if (![time, open, high, low, close].every(Number.isFinite)) return null;
  return {
    time: time < 10_000_000_000 ? time : time / 1_000,
    open,
    high,
    low,
    close,
    volume: Number.isFinite(volume) ? volume : 0,
  };
}

function barsFromSeries(value: unknown, seriesId: string): Candle[] {
  const series = (value as Record<string, SeriesPayload> | undefined)?.[seriesId];
  return (series?.s ?? []).map(toBar).filter((bar): bar is Candle => bar !== null);
}

function uniqueBars(bars: Candle[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const bar of bars) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function makeSymbol(name: string): Symbol {
  return {
    id: `tv-${name}`,
    name,
    displayName: displayName(name),
    category: "FOREX",
    contractSize: 100_000,
    tickSize: 0.0001,
    tickValue: 10,
    marginPercent: 1,
    maxLeverage: 100,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
  };
}

export function createTradingViewAdapter(options: TradingViewAdapterOptions = {}): OpenChartsAdapter {
  const symbols = [...new Set((options.symbols ?? FOREX_SYMBOLS).map(normalizeForexSymbol).filter(isForexSymbolName))];
  const openSymbols = new Map(symbols.map((symbol) => [tvSymbol(symbol), symbol]));
  const websocketUrl = options.websocketUrl ?? defaultWebsocketUrl();
  const makeWebSocket = options.websocketFactory ?? ((url: string) => new WebSocket(url));
  const subscribers = new Set<(event: MarketEvent) => void>();
  const stateListeners = new Set<(state: ConnectionState) => void>();
  const quoteCache = new Map<string, Quote>();
  const pendingHistory = new Map<string, {
    seriesId: string;
    request: CandleRequest;
    bars: Candle[];
    completed: boolean;
    awaitingMore: boolean;
    moreRequests: number;
    earliestBeforeMore: number | null;
    resolve: (bars: Candle[]) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  }>();
  const liveSeries = new Map<string, { symbol: string; lastTime: number; lastClose: number }>();
  const decoder = new TradingViewFrameDecoder();
  let socket: WebSocket | null = null;
  let openPromise: Promise<void> | null = null;
  let openResolve: (() => void) | null = null;
  let openReject: ((error: Error) => void) | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let manuallyDisconnected = false;
  let connectionState: ConnectionState = "disconnected";
  let quoteSession = "";
  let liveChartSession = "";
  let liveSymbols: string[] = symbols.slice(0, 1);
  let quoteSymbols: string[] = [];

  const setState = (state: ConnectionState) => {
    connectionState = state;
    for (const listener of stateListeners) listener(state);
  };

  const emit = (event: MarketEvent) => {
    for (const subscriber of subscribers) subscriber(event);
  };

  const send = (method: string, params: unknown[]) => {
    if (!socket || socket.readyState !== 1) return;
    const payload = JSON.stringify({ m: method, p: params });
    socket.send(encodeTradingViewFrame(payload));
  };

  const rejectPending = (error: Error) => {
    for (const pending of pendingHistory.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    pendingHistory.clear();
  };

  const finishHistory = (session: string) => {
    const pending = pendingHistory.get(session);
    if (!pending) return;
    clearTimeout(pending.timeout);
    pendingHistory.delete(session);
    const { fromMs, toMs, limit } = pending.request;
    const filtered = pending.bars.filter((bar) =>
      (fromMs == null || bar.time * 1_000 >= fromMs) && (toMs == null || bar.time * 1_000 < toMs),
    );
    pending.resolve(limit == null ? filtered : filtered.slice(-Math.max(1, limit)));
  };

  const requestMoreHistory = (session: string, pending: NonNullable<ReturnType<typeof pendingHistory.get>>) => {
    if (pending.request.fromMs == null || pending.moreRequests >= 4) {
      finishHistory(session);
      return;
    }
    pending.moreRequests += 1;
    pending.awaitingMore = true;
    pending.earliestBeforeMore = pending.bars[0]?.time ?? null;
    send("request_more_data", [session, pending.seriesId, 5_000]);
  };

  const configureLiveSessions = () => {
    if (!socket || socket.readyState !== 1) return;
    const nextSymbols = liveSymbols;
    if (quoteSession) {
      if (quoteSymbols.length > 0) send("quote_remove_symbols", [quoteSession, ...quoteSymbols.map(tvSymbol)]);
      if (nextSymbols.length > 0) send("quote_add_symbols", [quoteSession, ...nextSymbols.map(tvSymbol)]);
      quoteSymbols = nextSymbols;
    }
    if (liveChartSession) send("chart_delete_session", [liveChartSession]);
    liveSeries.clear();
    liveChartSession = id("cs");
    send("chart_create_session", [liveChartSession, ""]);
    nextSymbols.forEach((symbol, index) => {
      const alias = `tv_sym_${index}`;
      const seriesId = `tv_series_${index}`;
      send("resolve_symbol", [liveChartSession, alias, `=${JSON.stringify({ symbol: tvSymbol(symbol), adjustment: "splits", session: "extended" })}`]);
      send("create_series", [liveChartSession, seriesId, `s${index}`, alias, "1", 2]);
      liveSeries.set(seriesId, { symbol, lastTime: 0, lastClose: 0 });
    });
  };

  const handleMessage = (payload: string) => {
    if (payload.startsWith("~h~")) {
      socket?.send(encodeTradingViewFrame(payload));
      return;
    }
    let message: TradingViewMessage;
    try {
      message = JSON.parse(payload) as TradingViewMessage;
    } catch {
      return;
    }
    const params = message.p ?? [];
    if (message.m === "qsd") {
      const quote = params[1] as QuotePayload | undefined;
      const tvName = quote?.n;
      const values = quote?.v;
      const symbol = tvName
        ? openSymbols.get(tvName) ?? normalizeForexSymbol(tvName.replace(/^[^:]+:/, ""))
        : undefined;
      const lastPrice = Number(values?.lp);
      const bidValue = Number(values?.bid);
      const askValue = Number(values?.ask);
      const price = Number.isFinite(lastPrice) ? lastPrice : Number.isFinite(bidValue) ? bidValue : askValue;
      if (!symbol || !Number.isFinite(price)) return;
      const next: Quote = {
        symbol,
        bid: Number.isFinite(bidValue) ? bidValue : price,
        ask: Number.isFinite(askValue) ? askValue : price,
        timestamp: toTimestampMs(values?.lp_time),
      };
      quoteCache.set(symbol, next);
      emit({ type: "tick", ...next });
      return;
    }
    if (message.m === "timescale_update") {
      const session = String(params[0] ?? "");
      const data = params[1];
      for (const [seriesId, live] of liveSeries) {
        if (session !== liveChartSession) continue;
        const latest = uniqueBars(barsFromSeries(data, seriesId)).at(-1);
        if (!latest || (latest.time === live.lastTime && latest.close === live.lastClose)) continue;
        live.lastTime = latest.time;
        live.lastClose = latest.close;
        emit({ type: "candle", symbol: live.symbol, timeframe: "1m", ...latest, timestamp: latest.time * 1_000 });
      }
      const pending = pendingHistory.get(session);
      if (!pending) return;
      pending.bars = uniqueBars([...pending.bars, ...barsFromSeries(data, pending.seriesId)]);
      if (pending.completed && pending.awaitingMore) {
        pending.awaitingMore = false;
        const earliest = pending.bars[0]?.time ?? null;
        if (earliest == null || earliest <= (pending.request.fromMs ?? 0) / 1_000 || earliest === pending.earliestBeforeMore) {
          finishHistory(session);
        } else {
          requestMoreHistory(session, pending);
        }
      }
      return;
    }
    if (message.m === "series_error" || message.m === "critical_error") {
      const session = String(params[0] ?? "");
      const pending = pendingHistory.get(session);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pendingHistory.delete(session);
      pending.reject(new Error(`TradingView history request failed${params[1] ? `: ${String(params[1])}` : ""}`));
      return;
    }
    if (message.m === "series_completed") {
      const session = String(params[0] ?? "");
      const pending = pendingHistory.get(session);
      if (!pending) return;
      pending.completed = true;
      const earliest = pending.bars[0]?.time ?? null;
      if (pending.request.fromMs != null && earliest != null && earliest > pending.request.fromMs / 1_000) {
        requestMoreHistory(session, pending);
      } else {
        finishHistory(session);
      }
    }
  };

  const attachSocket = () => {
    manuallyDisconnected = false;
    setState("connecting");
    const next = makeWebSocket(websocketUrl);
    socket = next;
    next.onopen = () => {
      quoteSession = id("qs");
      send("set_auth_token", ["unauthorized_user_token"]);
      send("quote_create_session", [quoteSession, ""]);
      send("quote_set_fields", [quoteSession, "bid", "ask", "lp", "lp_time", "volume", "pricescale", "exchange", "short_name", "type"]);
      configureLiveSessions();
      setState("connected");
      openResolve?.();
      openPromise = null;
      openResolve = null;
      openReject = null;
    };
    next.onmessage = (event) => {
      if (typeof event.data === "string") {
        for (const payload of decoder.push(event.data)) handleMessage(payload);
        return;
      }
      if (typeof Blob !== "undefined" && event.data instanceof Blob) {
        void event.data.text().then((text) => {
          for (const payload of decoder.push(text)) handleMessage(payload);
        });
      }
    };
    next.onerror = () => {
      if (connectionState === "connecting") openReject?.(new Error("TradingView WebSocket connection failed"));
      setState("reconnecting");
    };
    next.onclose = () => {
      socket = null;
      quoteSession = "";
      quoteSymbols = [];
      liveChartSession = "";
      liveSeries.clear();
      rejectPending(new Error("TradingView WebSocket closed"));
      openReject?.(new Error("TradingView WebSocket closed"));
      openPromise = null;
      openResolve = null;
      openReject = null;
      if (manuallyDisconnected || subscribers.size === 0) setState("disconnected");
      else {
        setState("reconnecting");
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          void ensureConnected();
        }, 2_000);
      }
    };
  };

  const ensureConnected = (): Promise<void> => {
    if (socket?.readyState === 1) return Promise.resolve();
    if (openPromise) return openPromise;
    openPromise = new Promise<void>((resolve, reject) => {
      openResolve = resolve;
      openReject = reject;
      attachSocket();
    });
    return openPromise;
  };

  const marketData = {
    getSymbols: async (): Promise<Symbol[]> => symbols.map(makeSymbol),

    getCandles: async (request: CandleRequest): Promise<Candle[]> => {
      const interval = TIMEFRAME_INTERVAL[request.timeframe];
      if (!interval) throw new Error(`Unsupported TradingView timeframe: ${request.timeframe}`);
      await ensureConnected();
      const chartSession = id("cs");
      const seriesId = id("sds");
      const alias = id("sym");
      const count = Math.min(5_000, Math.max(1, request.fromMs != null ? 5_000 : request.limit ?? 500));
      return new Promise<Candle[]>((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingHistory.delete(chartSession);
          reject(new Error("TradingView history request timed out"));
        }, 20_000);
        pendingHistory.set(chartSession, {
          seriesId,
          request,
          bars: [],
          completed: false,
          awaitingMore: false,
          moreRequests: 0,
          earliestBeforeMore: null,
          resolve,
          reject,
          timeout,
        });
        send("chart_create_session", [chartSession, ""]);
        send("resolve_symbol", [chartSession, alias, `=${JSON.stringify({ symbol: tvSymbol(request.symbol), adjustment: "splits", session: "extended" })}`]);
        send("create_series", [chartSession, seriesId, "s1", alias, interval, count]);
      }).finally(() => {
        send("chart_delete_session", [chartSession]);
      });
    },

    getQuote: async (symbol: string): Promise<Quote | null> => {
      await ensureConnected();
      const normalized = normalizeForexSymbol(symbol);
      openSymbols.set(tvSymbol(normalized), normalized);
      const cached = quoteCache.get(normalized);
      if (cached) return cached;
      const tvName = tvSymbol(normalized);
      if (quoteSession) send("quote_add_symbols", [quoteSession, tvName]);
      return new Promise<Quote | null>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          settled = true;
          resolve(quoteCache.get(normalized) ?? null);
        }, 3_000);
        const poll = () => {
          if (settled) return;
          const quote = quoteCache.get(normalized);
          if (quote) {
            settled = true;
            clearTimeout(timer);
            resolve(quote);
            return;
          }
          if (timer) setTimeout(poll, 50);
        };
        poll();
      });
    },

    subscribe: (handler: (event: MarketEvent) => void): Unsubscribe => {
      subscribers.add(handler);
      void ensureConnected();
      return () => subscribers.delete(handler);
    },

    connect: () => {
      void ensureConnected();
    },

    disconnect: () => {
      manuallyDisconnected = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      rejectPending(new Error("TradingView WebSocket disconnected"));
      socket?.close();
      socket = null;
      setState("disconnected");
    },

    setSymbolInterest: (nextSymbols: string[]) => {
      liveSymbols = [...new Set(nextSymbols.map(normalizeForexSymbol).filter(isForexSymbolName))];
      for (const symbol of liveSymbols) openSymbols.set(tvSymbol(symbol), symbol);
      if (socket?.readyState === 1) configureLiveSessions();
    },

    onConnectionChange: (handler: (state: ConnectionState) => void): Unsubscribe => {
      stateListeners.add(handler);
      handler(connectionState);
      return () => stateListeners.delete(handler);
    },

    getConnectionState: () => connectionState,
  };

  return { name: "tradingview-ice-experimental", marketData };
}
