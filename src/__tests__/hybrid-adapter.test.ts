import { describe, expect, it, vi } from "vitest";
import type { Candle, Symbol } from "@/services/schemas";
import { createHybridAdapter } from "@/adapter/hybrid";
import { inverseForexSymbol, TRADINGVIEW_FOREX_SYMBOLS } from "@/adapter/forex-symbols";
import type { MarketDataSource, MarketEvent } from "@/adapter/types";

const YAHOO_FOREX_BASE = [
  "USD_IDR",
  "USD_JPY",
  "USD_CNY",
  "USD_INR",
  "USD_SGD",
  "USD_MYR",
  "USD_THB",
  "USD_KRW",
  "USD_HKD",
  "EUR_USD",
  "GBP_USD",
  "AUD_USD",
  "NZD_USD",
  "USD_CAD",
  "USD_CHF",
  "EUR_GBP",
  "EUR_JPY",
  "GBP_JPY",
  "AUD_JPY",
  "SGD_IDR",
  "EUR_IDR",
  "GBP_IDR",
  "AUD_IDR",
  "JPY_IDR",
  "CNY_IDR",
  "MYR_IDR",
  "THB_IDR",
];
type FakeState = "connected" | "connecting" | "reconnecting" | "disconnected";

function makeSymbol(name: string, category = "FOREX"): Symbol {
  return {
    id: name,
    name,
    displayName: name,
    category,
    contractSize: 100_000,
    tickSize: 0.00001,
    tickValue: 1,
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

function makeSource(symbols: Symbol[], state: "connected" | "disconnected" = "connected") {
  const subscribers = new Set<(event: MarketEvent) => void>();
  const stateListeners = new Set<(value: "connected" | "connecting" | "reconnecting" | "disconnected") => void>();
  let currentState: FakeState = state;
  const source: MarketDataSource & { emit: (event: MarketEvent) => void } = {
    getSymbols: vi.fn(async () => symbols),
    getCandles: vi.fn(async () => [] as Candle[]),
    getQuote: vi.fn(async () => null),
    subscribe: (handler) => {
      subscribers.add(handler);
      return () => subscribers.delete(handler);
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
    setSymbolInterest: vi.fn(),
    onConnectionChange: (handler) => {
      stateListeners.add(handler);
      handler(currentState);
      return () => stateListeners.delete(handler);
    },
    getConnectionState: () => currentState,
    emit: (event) => {
      for (const subscriber of subscribers) subscriber(event);
    },
  };
  return Object.assign(source, {
    setState: (next: "connected" | "connecting" | "reconnecting" | "disconnected") => {
      currentState = next;
      for (const listener of stateListeners) listener(next);
    },
  });
}

describe("Yahoo + TradingView hybrid adapter", () => {
  it("merges the Yahoo FX universe with the TradingView catalog", async () => {
    const yahooNames = [...YAHOO_FOREX_BASE, ...YAHOO_FOREX_BASE.map(inverseForexSymbol)];
    const yahoo = makeSource([makeSymbol("BBCA", "EQUITY"), ...yahooNames.map((name) => makeSymbol(name))]);
    const tradingView = makeSource(TRADINGVIEW_FOREX_SYMBOLS.map((name) => makeSymbol(name)));
    const adapter = createHybridAdapter({ yahoo, tradingView });

    const symbols = await adapter.marketData.getSymbols();

    expect(symbols.filter((symbol) => symbol.category === "FOREX")).toHaveLength(88);
    expect(symbols.some((symbol) => symbol.name === "BBCA")).toBe(true);
  });

  it("uses TradingView for FX and Yahoo for IDX, with Yahoo fallback", async () => {
    const yahooCandle = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 };
    const tradingViewCandle = { time: 2, open: 2, high: 3, low: 1.5, close: 2.5, volume: 20 };
    const yahoo = makeSource([makeSymbol("BBCA", "EQUITY"), makeSymbol("EUR_USD")]);
    const tradingView = makeSource([makeSymbol("EUR_USD")]);
    vi.mocked(yahoo.getCandles).mockImplementation(async () => [yahooCandle]);
    vi.mocked(tradingView.getCandles).mockImplementation(async () => [tradingViewCandle]);
    const adapter = createHybridAdapter({ yahoo, tradingView });
    await adapter.marketData.getSymbols();

    await expect(adapter.marketData.getCandles({ symbol: "EUR_USD", timeframe: "1h" })).resolves.toEqual([tradingViewCandle]);
    await expect(adapter.marketData.getCandles({ symbol: "BBCA", timeframe: "1d" })).resolves.toEqual([yahooCandle]);

    vi.mocked(tradingView.getCandles).mockRejectedValueOnce(new Error("TradingView unavailable"));
    await expect(adapter.marketData.getCandles({ symbol: "EUR_USD", timeframe: "1h" })).resolves.toEqual([yahooCandle]);
    expect(vi.mocked(tradingView.getCandles)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(yahoo.getCandles)).toHaveBeenCalledTimes(2);
  });

  it("suppresses Yahoo FX ticks while TradingView is connected", async () => {
    const yahoo = makeSource([makeSymbol("BBCA", "EQUITY"), makeSymbol("EUR_USD")]);
    const tradingView = makeSource([makeSymbol("EUR_USD")]);
    const adapter = createHybridAdapter({ yahoo, tradingView });
    await adapter.marketData.getSymbols();
    adapter.marketData.onConnectionChange?.(() => undefined);
    const events: MarketEvent[] = [];
    const unsubscribe = adapter.marketData.subscribe((event) => events.push(event));

    yahoo.emit({ type: "tick", symbol: "EUR_USD", bid: 1, ask: 1.1, timestamp: 1 });
    yahoo.emit({ type: "tick", symbol: "BBCA", bid: 100, ask: 100, timestamp: 1 });
    tradingView.emit({ type: "tick", symbol: "EUR_USD", bid: 1.2, ask: 1.3, timestamp: 1 });

    expect(events).toEqual([
      { type: "tick", symbol: "BBCA", bid: 100, ask: 100, timestamp: 1 },
      { type: "tick", symbol: "EUR_USD", bid: 1.2, ask: 1.3, timestamp: 1 },
    ]);

    tradingView.setState("reconnecting");
    yahoo.emit({ type: "tick", symbol: "EUR_USD", bid: 1.4, ask: 1.5, timestamp: 2 });
    expect(events.at(-1)).toEqual({ type: "tick", symbol: "EUR_USD", bid: 1.4, ask: 1.5, timestamp: 2 });
    unsubscribe();
  });

  it("falls back to Yahoo quotes when TradingView returns no quote", async () => {
    const yahoo = makeSource([makeSymbol("EUR_USD")]);
    const tradingView = makeSource([makeSymbol("EUR_USD")]);
    const yahooQuote = { symbol: "EUR_USD", bid: 1, ask: 1.1, timestamp: 123 };
    vi.mocked(yahoo.getQuote!).mockResolvedValue(yahooQuote);
    vi.mocked(tradingView.getQuote!).mockResolvedValue(null);
    const adapter = createHybridAdapter({ yahoo, tradingView });
    await adapter.marketData.getSymbols();

    await expect(adapter.marketData.getQuote?.("EUR_USD")).resolves.toEqual(yahooQuote);
    expect(vi.mocked(tradingView.getQuote!)).toHaveBeenCalledWith("EUR_USD");
    expect(vi.mocked(yahoo.getQuote!)).toHaveBeenCalledWith("EUR_USD");
  });
});
