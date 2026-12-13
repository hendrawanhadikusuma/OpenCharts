export interface TechnicalRating {
  symbol: string;
  interval: string;
  overall: number | null;
  movingAverage: number | null;
  oscillators: number | null;
}

const cache = new Map<string, { expiresAt: number; value: TechnicalRating | null }>();
const CACHE_MS = 60_000;

export async function getTechnicalRating(symbol: string, baseUrl = "/api"): Promise<TechnicalRating | null> {
  if (symbol.includes("_")) return null;
  const cached = cache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/tradingview/technicals/${encodeURIComponent(symbol)}`);
  if (!response.ok) throw new Error(`Technical rating request failed (${response.status})`);
  const payload = (await response.json()) as { rating?: TechnicalRating | null };
  cache.set(symbol, { expiresAt: Date.now() + CACHE_MS, value: payload.rating ?? null });
  return payload.rating ?? null;
}
