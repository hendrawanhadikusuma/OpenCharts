// Cloudflare Worker proxy for the read-only IDX/Yahoo adapter.
//
// The Worker uses the static asset /idx-symbols.json for the IDX snapshot and
// serves the rest of the deployed OpenCharts assets through ASSETS.

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart";
const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};

function json(value, init = {}) {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: { ...JSON_HEADERS, ...(init.headers || {}) },
  });
}

function yahooSymbol(symbol) {
  const normalized = symbol.trim().toUpperCase();
  return normalized.endsWith(".JK") ? normalized : `${normalized}.JK`;
}

function safeSymbol(symbol) {
  return /^[A-Z0-9.-]{1,20}$/i.test(symbol);
}

async function cachedFetch(request, ttlSeconds) {
  const cache = caches.default;
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request, {
    headers: { "user-agent": "OpenCharts Yahoo IDX proxy/1.0" },
  });
  if (!response.ok) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", `public, max-age=${ttlSeconds}`);
  const result = new Response(response.body, { status: response.status, headers });
  await cache.put(request, result.clone());
  return result;
}

function parseSymbols(raw) {
  const parsed = JSON.parse(raw || "[]");
  const rows = Array.isArray(parsed) ? parsed : parsed.symbols;
  if (!Array.isArray(rows)) throw new Error("idx-symbols.json must contain an array");
  return rows.filter((row) => row && typeof row.name === "string" && row.isActive !== false);
}

function parseCandles(payload, limit) {
  const result = payload?.chart?.result?.[0];
  const timestamps = result?.timestamp || [];
  const quote = result?.indicators?.quote?.[0] || {};
  const candles = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const open = quote.open?.[i];
    const high = quote.high?.[i];
    const low = quote.low?.[i];
    const close = quote.close?.[i];
    if (![open, high, low, close].every((value) => typeof value === "number")) continue;
    candles.push({
      time: timestamps[i],
      open,
      high,
      low,
      close,
      volume: typeof quote.volume?.[i] === "number" ? quote.volume[i] : 0,
    });
  }
  return candles.slice(-Math.min(Math.max(limit, 1), 2_000));
}

async function yahooJson(symbol, params, ttlSeconds) {
  const url = new URL(`${YAHOO_CHART}/${encodeURIComponent(yahooSymbol(symbol))}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await cachedFetch(new Request(url), ttlSeconds);
  if (!response.ok) throw new Error(`Yahoo returned ${response.status}`);
  return response.json();
}

async function symbolSnapshot(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL("/idx-symbols.json", request.url)));
  if (!response.ok) throw new Error("Missing /idx-symbols.json static asset");
  return parseSymbols(await response.text());
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ error: "GET required" }, { status: 405 });

  if (url.pathname === "/api/idx/symbols") {
    try {
      return json({ symbols: await symbolSnapshot(request, env) }, { headers: { "cache-control": "public, max-age=3600" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 500 });
    }
  }

  const candleMatch = url.pathname.match(/^\/api\/yahoo\/candles\/([^/]+)$/);
  if (candleMatch) {
    const symbol = decodeURIComponent(candleMatch[1]);
    if (!safeSymbol(symbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      const params = { interval: "1d" };
      if (url.searchParams.has("fromMs")) params.period1 = Math.floor(Number(url.searchParams.get("fromMs")) / 1000);
      if (url.searchParams.has("toMs")) params.period2 = Math.floor(Number(url.searchParams.get("toMs")) / 1000);
      if (!params.period1) params.range = "10y";
      const payload = await yahooJson(symbol, params, 300);
      return json({ candles: parseCandles(payload, Number(url.searchParams.get("limit") || 500)) });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  if (url.pathname === "/api/yahoo/quotes") {
    const symbols = (url.searchParams.get("symbols") || "")
      .split(",")
      .map((symbol) => symbol.trim())
      .filter((symbol) => safeSymbol(symbol))
      .slice(0, 50);
    const quotes = [];
    for (const symbol of symbols) {
      try {
        const payload = await yahooJson(symbol, { range: "5d", interval: "1d" }, 30);
        const meta = payload?.chart?.result?.[0]?.meta;
        const price = meta?.regularMarketPrice ?? meta?.previousClose;
        if (typeof price === "number") {
          quotes.push({ symbol, price, timestamp: (meta.regularMarketTime || Date.now() / 1000) * 1000 });
        }
      } catch {
        // One unavailable ticker should not block the rest of the watchlist.
      }
    }
    return json({ quotes });
  }

  return env.ASSETS.fetch(request);
}

export default { fetch: handle };
