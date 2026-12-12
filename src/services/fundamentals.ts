export interface FundamentalsData {
  profile: {
    website: string | null;
    sector: string | null;
    industry: string | null;
    employees: number | null;
    summary: string | null;
  };
  stats: {
    marketCap: number | null;
    trailingPe: number | null;
    dividendYield: number | null;
    beta: number | null;
    eps: number | null;
    sharesOutstanding: number | null;
    targetPrice: number | null;
    returnOnEquity: number | null;
  };
  earnings: { dates: Array<number | string> };
}

const cache = new Map<string, { expiresAt: number; value: FundamentalsData | null }>();
const CACHE_MS = 6 * 60 * 60 * 1_000;

export async function getFundamentals(symbol: string, baseUrl = "/api"): Promise<FundamentalsData | null> {
  if (symbol.includes("_")) return null;
  const cached = cache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/yahoo/fundamentals/${encodeURIComponent(symbol)}`);
  if (!response.ok) throw new Error(`Fundamentals request failed (${response.status})`);
  const payload = (await response.json()) as { fundamentals?: FundamentalsData | null };
  cache.set(symbol, { expiresAt: Date.now() + CACHE_MS, value: payload.fundamentals ?? null });
  return payload.fundamentals ?? null;
}
