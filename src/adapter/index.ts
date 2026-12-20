/**
 * Public entry point for embedding OpenCharts.
 *
 * Implement `OpenChartsAdapter`, hand it to `<OpenChartsProvider>`, and the
 * terminal runs against your backend — no fork, no patched files.
 */
export { OpenChartsProvider } from "./provider.tsx";
export {
  getAdapter,
  hasAdapter,
  onAdapterChange,
  setAdapter,
} from "./registry.ts";
export type {
  Account,
  CandleRequest,
  Candle,
  ClosedPosition,
  ConnectionState,
  MarketDataSource,
  MarketEvent,
  OpenChartsAdapter,
  Order,
  OrderModification,
  Page,
  PlaceOrderInput,
  Position,
  PositionModification,
  Quote,
  StorageDriver,
  Symbol,
  TradingEvent,
  TradingGateway,
  Unsubscribe,
} from "./types.ts";
export { createYahooIdxAdapter, type YahooIdxAdapterOptions } from "./yahoo-idx.ts";
export { createOandaAdapter, type OandaAdapterOptions } from "./oanda.ts";
export { createHybridAdapter, type HybridAdapterOptions } from "./hybrid.ts";
export { createTradingViewAdapter, type TradingViewAdapterOptions } from "./tradingview.ts";
export {
  inverseForexSymbol,
  isForexSymbolName,
  normalizeForexSymbol,
  FOREX_BASE_PAIRS,
  FOREX_SYMBOLS,
  TRADINGVIEW_FOREX_BASE_PAIRS,
  TRADINGVIEW_FOREX_SYMBOLS,
  YAHOO_FOREX_BASE_PAIRS,
} from "./forex-symbols.ts";
