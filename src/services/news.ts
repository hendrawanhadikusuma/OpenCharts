export interface NewsItem {
  id: string;
  title: string;
  published: number;
  source: string;
  storyUrl: string | null;
  paywall: boolean;
  symbols: string[];
}

interface NewsResponse {
  news?: NewsItem[];
}

const cache = new Map<string, { expiresAt: number; value: NewsItem[] }>();
const CACHE_MS = 5 * 60_000;

export async function getNews(options: { symbol?: string; scope?: "symbol" | "macro" } = {}): Promise<NewsItem[]> {
  const scope = options.scope ?? "symbol";
  const symbol = options.symbol?.trim().toUpperCase() ?? "";
  const key = `${scope}:${symbol}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const params = new URLSearchParams({ scope });
  if (symbol) params.set("symbol", symbol);
  const response = await fetch(`/api/news?${params.toString()}`);
  if (!response.ok) throw new Error(`News request failed (${response.status})`);
  const payload = (await response.json()) as NewsResponse;
  const value = Array.isArray(payload.news) ? payload.news : [];
  cache.set(key, { expiresAt: Date.now() + CACHE_MS, value });
  return value;
}

export function formatNewsTime(timestamp: number): string {
  const date = new Date(timestamp * 1_000);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
