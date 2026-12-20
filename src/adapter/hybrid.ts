import type { Candle, Symbol } from "../services/schemas.ts";
import { isForexSymbolName, normalizeForexSymbol } from "./forex-symbols.ts";
import type {
  CandleRequest,
  ConnectionState,
  MarketDataSource,
  MarketEvent,
  OpenChartsAdapter,
  Quote,
  Unsubscribe,
} from "./types.ts";

export interface HybridAdapterOptions {
  yahoo: MarketDataSource;
  /** Preferred FX source. When absent, the legacy OANDA source remains supported. */
  tradingView?: MarketDataSource;
  /** Backward-compatible FX source for existing hosts. */
  oanda?: MarketDataSource;
}

function symbolKey(symbol: string): string {
  return normalizeForexSymbol(symbol);
}

function isForexRequest(symbol: string, forexSymbols: Set<string>): boolean {
  return forexSymbols.has(symbolKey(symbol)) || isForexSymbolName(symbol);
}

function isForexEvent(event: MarketEvent, forexSymbols: Set<string>): boolean {
  return isForexRequest(event.symbol, forexSymbols);
}

function addSymbols(target: Map<string, Symbol>, symbols: Symbol[], forexSymbols: Set<string>) {
  for (const symbol of symbols) {
    const key = symbolKey(symbol.name);
    if (symbol.category === "FOREX" || isForexSymbolName(symbol.name)) forexSymbols.add(key);
    if (!target.has(symbol.name)) target.set(symbol.name, symbol);
  }
}

async function firstCandles(source: MarketDataSource | undefined, request: CandleRequest): Promise<Candle[] | null> {
  if (!source) return null;
  try {
    const candles = await source.getCandles(request);
    return candles.length > 0 ? candles : null;
  } catch {
    return null;
  }
}

async function firstQuote(source: MarketDataSource | undefined, symbol: string): Promise<Quote | null> {
  if (!source?.getQuote) return null;
  try {
    return await source.getQuote(symbol);
  } catch {
    return null;
  }
}

export function createHybridAdapter(options: HybridAdapterOptions): OpenChartsAdapter {
  const listeners = new Set<(state: ConnectionState) => void>();
  let yahooState: ConnectionState = "disconnected";
  let tradingViewState: ConnectionState = "disconnected";
  let oandaState: ConnectionState = "disconnected";
  const forexSymbols = new Set<string>();

  const emitState = () => {
    const states = [yahooState, tradingViewState, oandaState];
    const state = states.includes("connected")
      ? "connected"
      : states.includes("connecting")
        ? "connecting"
        : states.includes("reconnecting")
          ? "reconnecting"
          : "disconnected";
    for (const listener of listeners) listener(state);
  };

  const hasTradingView = options.tradingView != null;
  const fxSource = options.tradingView ?? options.oanda;

  const marketData = {
    getSymbols: async (): Promise<Symbol[]> => {
      const results = await Promise.allSettled([
        options.yahoo.getSymbols(),
        options.tradingView?.getSymbols() ?? Promise.resolve([]),
        !options.tradingView ? options.oanda?.getSymbols() ?? Promise.resolve([]) : Promise.resolve([]),
      ]);
      const merged = new Map<string, Symbol>();
      for (const result of results) {
        if (result.status === "fulfilled") addSymbols(merged, result.value, forexSymbols);
      }
      return [...merged.values()];
    },

    getCandles: async (request: CandleRequest): Promise<Candle[]> => {
      if (!isForexRequest(request.symbol, forexSymbols)) return options.yahoo.getCandles(request);
      if (hasTradingView) {
        const tradingViewCandles = await firstCandles(options.tradingView, request);
        if (tradingViewCandles) return tradingViewCandles;
        return options.yahoo.getCandles(request);
      }
      if (options.oanda) {
        const oandaCandles = await firstCandles(options.oanda, request);
        if (oandaCandles) return oandaCandles;
      }
      return options.yahoo.getCandles(request);
    },

    getQuote: async (symbol: string): Promise<Quote | null> => {
      if (!isForexRequest(symbol, forexSymbols)) return (await firstQuote(options.yahoo, symbol)) ?? null;
      if (hasTradingView) return (await firstQuote(options.tradingView, symbol)) ?? (await firstQuote(options.yahoo, symbol));
      if (options.oanda) return (await firstQuote(options.oanda, symbol)) ?? (await firstQuote(options.yahoo, symbol));
      return (await firstQuote(options.yahoo, symbol)) ?? null;
    },

    subscribe: (handler: (event: MarketEvent) => void): Unsubscribe => {
      const offYahoo = options.yahoo.subscribe((event) => {
        if (hasTradingView && tradingViewState === "connected" && isForexEvent(event, forexSymbols)) return;
        handler(event);
      });
      const offFx = fxSource?.subscribe(handler);
      return () => {
        offYahoo();
        offFx?.();
      };
    },

    connect: () => {
      void options.yahoo.connect?.();
      void options.tradingView?.connect?.();
      if (!options.tradingView) void options.oanda?.connect?.();
    },

    disconnect: () => {
      options.yahoo.disconnect?.();
      options.tradingView?.disconnect?.();
      if (!options.tradingView) options.oanda?.disconnect?.();
    },

    setSymbolInterest: (symbols: string[]) => {
      options.yahoo.setSymbolInterest?.(symbols);
      const forex = symbols.filter((symbol) => isForexRequest(symbol, forexSymbols));
      options.tradingView?.setSymbolInterest?.(forex);
      if (!options.tradingView) options.oanda?.setSymbolInterest?.(forex);
    },

    onConnectionChange: (handler: (state: ConnectionState) => void): Unsubscribe => {
      listeners.add(handler);
      const offYahoo = options.yahoo.onConnectionChange?.((state) => {
        yahooState = state;
        emitState();
      });
      const offTradingView = options.tradingView?.onConnectionChange?.((state) => {
        tradingViewState = state;
        emitState();
      });
      const offOanda = options.oanda?.onConnectionChange?.((state) => {
        oandaState = state;
        emitState();
      });
      emitState();
      return () => {
        listeners.delete(handler);
        offYahoo?.();
        offTradingView?.();
        offOanda?.();
      };
    },

    getConnectionState: () => {
      if (yahooState === "connected" || tradingViewState === "connected" || oandaState === "connected") return "connected";
      if (yahooState === "connecting" || tradingViewState === "connecting" || oandaState === "connecting") return "connecting";
      if (yahooState === "reconnecting" || tradingViewState === "reconnecting" || oandaState === "reconnecting") return "reconnecting";
      return "disconnected";
    },
  };

  return { name: hasTradingView ? "hybrid-yahoo-tradingview" : "hybrid", marketData };
}
