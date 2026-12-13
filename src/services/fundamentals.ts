export interface FundamentalsData {
  profile: {
    website: string | null;
    sector: string | null;
    industry: string | null;
    employees: number | null;
    summary: string | null;
    ceo: string | null;
    location: string | null;
    founded: string | null;
    isin: string | null;
    currency: string | null;
  };
  stats: {
    marketCap: number | null;
    trailingPe: number | null;
    dividendYield: number | null;
    beta: number | null;
    eps: number | null;
    sharesOutstanding: number | null;
    floatShares: number | null;
    targetPrice: number | null;
    returnOnEquity: number | null;
    priceSales: number | null;
    revenue: number | null;
    netIncome: number | null;
  };
  earnings: {
    dates: Array<number | string>;
    currency: string | null;
    lastAmount: number | null;
    lastEstimate: number | null;
    lastSurprise: number | null;
    revenueLastAmount: number | null;
    revenueLastEstimate: number | null;
    estimate: number | null;
    revenueEstimate: number | null;
    history: Array<{
      period: string;
      date: number | string | null;
      actual: number | null;
      estimate: number | null;
      surprisePercent: number | null;
    }>;
  };
  dividends: {
    currency: string | null;
    type: string | null;
    recentAmount: number | null;
    yield: number | null;
    payoutRatio: number | null;
    retainedRatio: number | null;
    upcomingAmount: number | null;
    upcomingExDate: number | null;
  };
  revenueSegments: {
    currency: string | null;
    business: { label: string | null; last: number | null; previous: number | null } | null;
    region: { label: string | null; last: number | null; previous: number | null } | null;
  };
  financials: {
    currency: string | null;
    fiscalPeriod: string | null;
    totalAssets: number | null;
    totalLiabilities: number | null;
    freeCashFlow: number | null;
    operatingCashFlow: number | null;
    revenue: number | null;
    netIncome: number | null;
  };
}

const cache = new Map<string, { expiresAt: number; value: FundamentalsData | null }>();
const CACHE_MS = 6 * 60 * 60 * 1_000;
const descriptionCache = new Map<string, { expiresAt: number; value: string | null }>();

export async function getFundamentals(symbol: string, baseUrl = "/api"): Promise<FundamentalsData | null> {
  if (symbol.includes("_")) return null;
  const cached = cache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const base = baseUrl.replace(/\/$/, "");
  try {
    const response = await fetch(`${base}/tradingview/overview/${encodeURIComponent(symbol)}?v=2`);
    if (response.ok) {
      const payload = (await response.json()) as { fundamentals?: FundamentalsData | null };
      if (payload.fundamentals) {
        cache.set(symbol, { expiresAt: Date.now() + CACHE_MS, value: payload.fundamentals });
        return payload.fundamentals;
      }
    }
  } catch {
    // Yahoo remains the fallback when TradingView's undocumented endpoint changes.
  }
  const response = await fetch(`${base}/yahoo/fundamentals/${encodeURIComponent(symbol)}`);
  if (!response.ok) throw new Error(`Fundamentals request failed (${response.status})`);
  const payload = (await response.json()) as { fundamentals?: FundamentalsData | null };
  cache.set(symbol, { expiresAt: Date.now() + CACHE_MS, value: payload.fundamentals ?? null });
  return payload.fundamentals ?? null;
}

export async function getSymbolDescription(symbol: string, baseUrl = "/api"): Promise<string | null> {
  if (symbol.includes("_")) return null;
  const cached = descriptionCache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/tradingview/profile/${encodeURIComponent(symbol)}`);
  if (!response.ok) throw new Error(`Profile request failed (${response.status})`);
  const payload = (await response.json()) as { description?: string | null };
  descriptionCache.set(symbol, { expiresAt: Date.now() + 24 * 60 * 60 * 1_000, value: payload.description ?? null });
  return payload.description ?? null;
}
