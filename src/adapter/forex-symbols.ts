export const TRADINGVIEW_FOREX_BASE_PAIRS = [
  "EURUSD",
  "GBPUSD",
  "USDJPY",
  "USDCHF",
  "AUDUSD",
  "NZDUSD",
  "USDCAD",
  "EURGBP",
  "EURJPY",
  "GBPJPY",
  "EURCHF",
  "EURAUD",
  "AUDNZD",
  "AUDCAD",
  "AUDCHF",
  "AUDJPY",
  "CADJPY",
  "CHFJPY",
  "NZDJPY",
  "GBPCHF",
  "GBPCAD",
  "GBPAUD",
  "GBPNZD",
  "EURNZD",
  "EURCAD",
  "NZDCAD",
  "CADCHF",
  "NZDCHF",
  "USDIDR",
  "SGDIDR",
  "EURIDR",
  "GBPIDR",
  "AUDIDR",
  "JPYIDR",
  "CNYIDR",
  "MYRIDR",
  "THBIDR",
] as const;

export const YAHOO_FOREX_BASE_PAIRS = [
  "USDIDR",
  "USDJPY",
  "USDCNY",
  "USDINR",
  "USDSGD",
  "USDMYR",
  "USDTHB",
  "USDKRW",
  "USDHKD",
  "EURUSD",
  "GBPUSD",
  "AUDUSD",
  "NZDUSD",
  "USDCAD",
  "USDCHF",
  "EURGBP",
  "EURJPY",
  "GBPJPY",
  "AUDJPY",
  "SGDIDR",
  "EURIDR",
  "GBPIDR",
  "AUDIDR",
  "JPYIDR",
  "CNYIDR",
  "MYRIDR",
  "THBIDR",
] as const;

export const FOREX_BASE_PAIRS = [
  ...new Set([...TRADINGVIEW_FOREX_BASE_PAIRS, ...YAHOO_FOREX_BASE_PAIRS]),
];

export function normalizeForexSymbol(symbol: string): string {
  const value = symbol.trim().toUpperCase();
  if (value.includes(":")) return value;
  const compact = value.replaceAll("_", "").replaceAll("/", "");
  return /^[A-Z]{6}$/.test(compact) ? `${compact.slice(0, 3)}_${compact.slice(3)}` : value;
}

export function inverseForexSymbol(symbol: string): string {
  const normalized = normalizeForexSymbol(symbol);
  if (normalized.includes(":")) return normalized;
  const compact = normalized.replace("_", "");
  return `${compact.slice(3)}_${compact.slice(0, 3)}`;
}

export function isForexSymbolName(symbol: string): boolean {
  return /^[A-Z]{3}_[A-Z]{3}$/.test(normalizeForexSymbol(symbol));
}

export const TRADINGVIEW_FOREX_SYMBOLS = [
  ...new Set(
    TRADINGVIEW_FOREX_BASE_PAIRS.flatMap((pair) => [
      normalizeForexSymbol(pair),
      inverseForexSymbol(pair),
    ]),
  ),
];

export const FOREX_SYMBOLS = [
  ...new Set(
    FOREX_BASE_PAIRS.flatMap((pair) => [
      normalizeForexSymbol(pair),
      inverseForexSymbol(pair),
    ]),
  ),
];
