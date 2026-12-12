import type { Candle, Symbol } from "../services/schemas.ts";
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
  oanda: MarketDataSource;
}

function isOandaSymbol(symbol: string): boolean {
  return /^[A-Z]{3}_[A-Z]{3}$/.test(symbol);
}

function sourceFor(symbol: string, options: HybridAdapterOptions): MarketDataSource {
  return isOandaSymbol(symbol) ? options.oanda : options.yahoo;
}

export function createHybridAdapter(options: HybridAdapterOptions): OpenChartsAdapter {
  const listeners = new Set<(state: ConnectionState) => void>();
  let yahooState: ConnectionState = "disconnected";
  let oandaState: ConnectionState = "disconnected";

  const emitState = () => {
    const state =
      yahooState === "connected" || oandaState === "connected"
        ? "connected"
        : yahooState === "connecting" || oandaState === "connecting"
          ? "connecting"
          : yahooState === "reconnecting" || oandaState === "reconnecting"
            ? "reconnecting"
            : "disconnected";
    for (const listener of listeners) listener(state);
  };

  const marketData: MarketDataSource = {
    getSymbols: async (): Promise<Symbol[]> => {
      const results = await Promise.allSettled([options.yahoo.getSymbols(), options.oanda.getSymbols()]);
      return results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
    },

    getCandles: (request: CandleRequest): Promise<Candle[]> =>
      sourceFor(request.symbol, options).getCandles(request),

    getQuote: async (symbol: string): Promise<Quote | null> =>
      (await sourceFor(symbol, options).getQuote?.(symbol)) ?? null,

    subscribe: (handler: (event: MarketEvent) => void): Unsubscribe => {
      const offYahoo = options.yahoo.subscribe(handler);
      const offOanda = options.oanda.subscribe(handler);
      return () => {
        offYahoo();
        offOanda();
      };
    },

    connect: () => {
      void options.yahoo.connect?.();
      void options.oanda.connect?.();
    },

    disconnect: () => {
      options.yahoo.disconnect?.();
      options.oanda.disconnect?.();
    },

    setSymbolInterest: (symbols: string[]) => {
      options.yahoo.setSymbolInterest?.(symbols.filter((symbol) => !isOandaSymbol(symbol)));
      options.oanda.setSymbolInterest?.(symbols.filter(isOandaSymbol));
    },

    onConnectionChange: (handler: (state: ConnectionState) => void): Unsubscribe => {
      listeners.add(handler);
      const offYahoo = options.yahoo.onConnectionChange?.((state) => {
        yahooState = state;
        emitState();
      });
      const offOanda = options.oanda.onConnectionChange?.((state) => {
        oandaState = state;
        emitState();
      });
      emitState();
      return () => {
        listeners.delete(handler);
        offYahoo?.();
        offOanda?.();
      };
    },

    getConnectionState: () => {
      if (yahooState === "connected" || oandaState === "connected") return "connected";
      if (yahooState === "connecting" || oandaState === "connecting") return "connecting";
      if (yahooState === "reconnecting" || oandaState === "reconnecting") return "reconnecting";
      return "disconnected";
    },
  };

  return { name: "hybrid", marketData };
}
