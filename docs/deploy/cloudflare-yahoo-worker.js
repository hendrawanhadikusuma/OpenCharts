// Cloudflare Worker proxy for the read-only IDX/Yahoo adapter.
//
// The Worker uses the static asset /idx-symbols.json for the IDX snapshot and
// serves the rest of the deployed OpenCharts assets through ASSETS.

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart";
const YAHOO_SUMMARY = "https://query1.finance.yahoo.com/v10/finance/quoteSummary";
const TV_DESCRIPTION = "https://www.tradingview.com/api/v1/symbol-ast-description/";
const TV_SYMBOL_PAGE = "https://www.tradingview.com/symbols";
const TV_SCANNER = "https://scanner.tradingview.com";
const TV_NEWS = "https://news-mediator.tradingview.com/public/view/v1/symbol";
const MACRO_NEWS_SYMBOLS = ["IDX:COMPOSITE", "TVC:DXY", "TVC:US10Y", "NYMEX:CL1!"];
// Yahoo has no supported forex-instrument catalogue. Keep a small, explicit
// universe so the public symbol search remains deterministic and cacheable.
const YAHOO_FOREX_BASE_SYMBOLS = [
  ["USD_IDR", "IDR=X", "US Dollar / Indonesian Rupiah", 0.01],
  ["USD_JPY", "JPY=X", "US Dollar / Japanese Yen", 0.001],
  ["USD_CNY", "CNY=X", "US Dollar / Chinese Yuan", 0.0001],
  ["USD_INR", "INR=X", "US Dollar / Indian Rupee", 0.0001],
  ["USD_SGD", "SGD=X", "US Dollar / Singapore Dollar", 0.0001],
  ["USD_MYR", "MYR=X", "US Dollar / Malaysian Ringgit", 0.0001],
  ["USD_THB", "THB=X", "US Dollar / Thai Baht", 0.0001],
  ["USD_KRW", "KRW=X", "US Dollar / South Korean Won", 0.01],
  ["USD_HKD", "HKD=X", "US Dollar / Hong Kong Dollar", 0.0001],
  ["EUR_USD", "EURUSD=X", "Euro / US Dollar", 0.00001],
  ["GBP_USD", "GBPUSD=X", "British Pound / US Dollar", 0.00001],
  ["AUD_USD", "AUDUSD=X", "Australian Dollar / US Dollar", 0.00001],
  ["NZD_USD", "NZDUSD=X", "New Zealand Dollar / US Dollar", 0.00001],
  ["USD_CAD", "CAD=X", "US Dollar / Canadian Dollar", 0.00001],
  ["USD_CHF", "CHF=X", "US Dollar / Swiss Franc", 0.00001],
  ["EUR_GBP", "EURGBP=X", "Euro / British Pound", 0.00001],
  ["EUR_JPY", "EURJPY=X", "Euro / Japanese Yen", 0.001],
  ["GBP_JPY", "GBPJPY=X", "British Pound / Japanese Yen", 0.001],
  ["AUD_JPY", "AUDJPY=X", "Australian Dollar / Japanese Yen", 0.001],
  ["SGD_IDR", "SGDIDR=X", "Singapore Dollar / Indonesian Rupiah", 0.01],
  ["EUR_IDR", "EURIDR=X", "Euro / Indonesian Rupiah", 0.01],
  ["GBP_IDR", "GBPIDR=X", "British Pound / Indonesian Rupiah", 0.01],
  ["AUD_IDR", "AUDIDR=X", "Australian Dollar / Indonesian Rupiah", 0.01],
  ["JPY_IDR", "JPYIDR=X", "Japanese Yen / Indonesian Rupiah", 0.01],
  ["CNY_IDR", "CNYIDR=X", "Chinese Yuan / Indonesian Rupiah", 0.01],
  ["MYR_IDR", "MYRIDR=X", "Malaysian Ringgit / Indonesian Rupiah", 0.01],
  ["THB_IDR", "THBIDR=X", "Thai Baht / Indonesian Rupiah", 0.01],
];
const YAHOO_FOREX_SYMBOLS = [
  ...YAHOO_FOREX_BASE_SYMBOLS,
  ...YAHOO_FOREX_BASE_SYMBOLS.map(([name, ticker, displayName, tickSize]) => {
    const [base, quote] = name.split("_");
    return [`${quote}_${base}`, ticker, displayName.split(" / ").reverse().join(" / "), tickSize];
  }),
];
const YAHOO_FOREX_BY_NAME = new Map(YAHOO_FOREX_SYMBOLS.map(([name, ticker]) => [name, ticker]));
const YAHOO_FOREX_INVERSE_NAMES = new Set(
  YAHOO_FOREX_BASE_SYMBOLS.map(([name]) => {
    const [base, quote] = name.split("_");
    return `${quote}_${base}`;
  }),
);
const technicalCache = new Map();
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
  if (YAHOO_FOREX_BY_NAME.has(normalized)) return YAHOO_FOREX_BY_NAME.get(normalized);
  if (normalized.endsWith("=X")) return normalized;
  if (/^[A-Z]{3}_[A-Z]{3}$/.test(normalized)) return normalized.replace("_", "") + "=X";
  return normalized.endsWith(".JK") ? normalized : `${normalized}.JK`;
}

function isInverseForex(symbol) {
  return YAHOO_FOREX_INVERSE_NAMES.has(symbol.trim().toUpperCase());
}

function safeSymbol(symbol) {
  return /^[A-Z0-9_.=-]{1,20}$/i.test(symbol);
}

async function proxyTradingViewWebSocket(request, url) {
  const upstreamUrl = new URL("wss://data.tradingview.com/socket.io/websocket");
  upstreamUrl.search = url.search;
  const upstreamResponse = await fetch(upstreamUrl, {
    headers: {
      Upgrade: "websocket",
      Origin: "https://www.tradingview.com",
      Referer: "https://www.tradingview.com/",
      "User-Agent": request.headers.get("User-Agent") || "Mozilla/5.0 OpenCharts TradingView proxy",
    },
  });
  const upstream = upstreamResponse.webSocket;
  if (!upstream) {
    return new Response("TradingView upstream did not accept WebSocket", { status: 502 });
  }

  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept({ allowHalfOpen: true });
  upstream.accept({ allowHalfOpen: true });

  const closePeer = (peer, event) => {
    try {
      peer.close(event?.code || 1000, event?.reason || "Proxy closed");
    } catch {
      // The peer may already be closed.
    }
  };
  server.addEventListener("message", (event) => upstream.send(event.data));
  upstream.addEventListener("message", (event) => server.send(event.data));
  server.addEventListener("close", (event) => closePeer(upstream, event));
  upstream.addEventListener("close", (event) => closePeer(server, event));
  server.addEventListener("error", () => closePeer(upstream));
  upstream.addEventListener("error", () => closePeer(server));

  return new Response(null, { status: 101, webSocket: client });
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

function forexSnapshot() {
  return YAHOO_FOREX_SYMBOLS.map(([name, , displayName, tickSize]) => ({
    id: name,
    name,
    displayName,
    category: "FOREX",
    contractSize: 1,
    tickSize,
    tickValue: tickSize,
    marginPercent: 100,
    maxLeverage: 1,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
  }));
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

function aggregateFourHour(candles) {
  const grouped = new Map();
  for (const candle of candles) {
    const bucket = Math.floor(candle.time / 14_400) * 14_400;
    const current = grouped.get(bucket);
    if (!current) {
      grouped.set(bucket, { ...candle, time: bucket });
      continue;
    }
    current.high = Math.max(current.high, candle.high);
    current.low = Math.min(current.low, candle.low);
    current.close = candle.close;
    current.volume += candle.volume;
  }
  return [...grouped.values()].sort((a, b) => a.time - b.time);
}

function invertCandles(candles) {
  return candles.map((candle) => ({
    time: candle.time,
    open: 1 / candle.open,
    high: 1 / candle.low,
    low: 1 / candle.high,
    close: 1 / candle.close,
    volume: candle.volume,
  }));
}

function yahooInterval(timeframe) {
  const intervals = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "1h",
    "4h": "1h",
    "1d": "1d",
    "1w": "1wk",
    "1mo": "1mo",
  };
  return intervals[timeframe] || null;
}

function yahooRange(timeframe) {
  if (timeframe === "1m") return "7d";
  if (["5m", "15m", "30m"].includes(timeframe)) return "60d";
  if (["1h", "4h"].includes(timeframe)) return "730d";
  if (timeframe === "1w") return "10y";
  if (timeframe === "1mo") return "20y";
  return "10y";
}

async function yahooJson(symbol, params, ttlSeconds) {
  const url = new URL(`${YAHOO_CHART}/${encodeURIComponent(yahooSymbol(symbol))}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await cachedFetch(new Request(url), ttlSeconds);
  if (!response.ok) throw new Error(`Yahoo returned ${response.status}`);
  return response.json();
}

async function yahooSummary(symbol, modules, ttlSeconds) {
  const url = new URL(`${YAHOO_SUMMARY}/${encodeURIComponent(yahooSymbol(symbol))}`);
  url.searchParams.set("modules", modules.join(","));
  const response = await cachedFetch(new Request(url), ttlSeconds);
  if (!response.ok) throw new Error(`Yahoo returned ${response.status}`);
  const payload = await response.json();
  return payload?.quoteSummary?.result?.[0] ?? null;
}

async function tradingViewDescription(symbol) {
  const url = new URL(TV_DESCRIPTION);
  url.searchParams.set("symbol", `IDX:${symbol.toUpperCase()}`);
  const response = await cachedFetch(new Request(url), 86_400);
  if (!response.ok) throw new Error(`TradingView returned ${response.status}`);
  const payload = await response.json();
  const text = Array.isArray(payload?.children) ? payload.children.filter((item) => typeof item === "string").join(" ") : "";
  return text || null;
}

async function tradingViewJson(path, ttlSeconds) {
  const url = new URL(path);
  url.searchParams.set("component-data-only", "1");
  const response = await cachedFetch(new Request(url), ttlSeconds);
  if (!response.ok) throw new Error(`TradingView page returned ${response.status}`);
  return response.json();
}

function scannerMarket(symbol) {
  return symbol.startsWith("FX_IDC:") || symbol.startsWith("FX:") ? "forex" : "indonesia";
}

async function tradingViewTechnicalRating(symbol) {
  const cached = technicalCache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch(`${TV_SCANNER}/${scannerMarket(symbol)}/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "OpenCharts TradingView rating proxy/1.0" },
    body: JSON.stringify({
      symbols: { tickers: [symbol], query: { types: [] } },
      columns: ["Recommend.All", "Recommend.MA", "Recommend.Other"],
    }),
  });
  if (!response.ok) throw new Error(`TradingView scanner returned ${response.status}`);
  const payload = await response.json();
  const row = payload?.data?.[0];
  const values = Array.isArray(row?.d) ? row.d : [];
  const value = {
    symbol,
    interval: "1D",
    overall: tvNumber(values[0]),
    movingAverage: tvNumber(values[1]),
    oscillators: tvNumber(values[2]),
  };
  technicalCache.set(symbol, { expiresAt: Date.now() + 60_000, value });
  return value;
}

function tvNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function tvDate(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function mapTradingViewFundamentals(overview, financials, yahooEarnings) {
  const symbol = overview?.data?.symbol || {};
  const descriptions = financials?.descriptions || {};
  const balance = descriptions["Balance sheet"]?.data || {};
  const cashFlow = descriptions["Cash flow"]?.data || {};
  const income = descriptions["Income statements"]?.data || {};
  const statistics = descriptions.Statistics?.data || {};
  const dividends = descriptions.Dividends?.data || {};
  const earnings = descriptions.Earnings?.data || {};
  const revenue = descriptions.Revenue?.data || {};
  const nextEarnings = tvDate(symbol.earnings_release_next_date_fq);
  const lastEarnings = tvDate(symbol.earnings_release_date);
  const dividendYield = tvNumber(dividends.dividendsYield);
  const recentDividend = tvNumber(dividends.dividendAmountRecent);
  const eps = tvNumber(symbol.earnings_per_share_basic_ttm);
  const payoutRatio = recentDividend != null && eps != null && eps > 0 ? Math.min(1, Math.max(0, recentDividend / eps)) : null;
  return {
    profile: {
      website: typeof symbol.web_site_url === "string" ? symbol.web_site_url : null,
      sector: typeof symbol.sector === "string" ? symbol.sector : null,
      industry: typeof symbol.industry === "string" ? symbol.industry : null,
      employees: tvNumber(symbol.number_of_employees),
      summary: typeof symbol.short_description === "string" ? symbol.short_description : null,
      ceo: typeof symbol.ceo === "string" ? symbol.ceo : null,
      location: typeof symbol.location === "string" ? symbol.location : null,
      founded: typeof symbol.founded === "string" ? symbol.founded : null,
      isin: typeof symbol.isin_displayed === "string" ? symbol.isin_displayed : null,
      currency: typeof symbol.fundamental_currency_code === "string" ? symbol.fundamental_currency_code : null,
    },
    stats: {
      marketCap: tvNumber(symbol.market_cap_basic),
      trailingPe: tvNumber(symbol.price_earnings_ttm),
      dividendYield: dividendYield == null ? null : dividendYield / 100,
      beta: tvNumber(symbol.beta_1_year),
      eps,
      sharesOutstanding: tvNumber(symbol.total_shares_outstanding),
      floatShares: tvNumber(symbol.float_shares_outstanding_current),
      targetPrice: null,
      returnOnEquity: null,
      priceSales: tvNumber(statistics.priceSalesRatio),
      revenue: tvNumber(symbol.total_revenue_fy),
      netIncome: tvNumber(symbol.net_income),
    },
    earnings: {
      dates: [nextEarnings, lastEarnings].filter((value) => value != null),
      currency: typeof earnings.currencyCode === "string" ? earnings.currencyCode.trim() : null,
      lastAmount: tvNumber(earnings.earningsLastAmount),
      lastEstimate: tvNumber(earnings.earningsLastEstimate),
      lastSurprise: tvNumber(earnings.earningsLastSurprise),
      revenueLastAmount: tvNumber(earnings.revenuesLastAmount),
      revenueLastEstimate: tvNumber(earnings.revenuesLastEstimate),
      estimate: tvNumber(earnings.earningsEstimate),
      revenueEstimate: tvNumber(earnings.revenuesEstimate),
      history: mapYahooEarningsHistory(yahooEarnings),
    },
    dividends: {
      currency: typeof dividends.currencyCode === "string" ? dividends.currencyCode.trim() : null,
      type: typeof dividends.dividendType === "string" ? dividends.dividendType : null,
      recentAmount: recentDividend,
      yield: tvNumber(dividends.dividendsYield) == null ? null : tvNumber(dividends.dividendsYield) / 100,
      payoutRatio,
      retainedRatio: payoutRatio == null ? null : 1 - payoutRatio,
      upcomingAmount: tvNumber(dividends.dividendAmountUpcoming),
      upcomingExDate: tvDate(dividends.dividendExDateUpcoming),
    },
    revenueSegments: {
      currency: typeof revenue.currencyCode === "string" ? revenue.currencyCode.trim() : null,
      business: revenue.segByBusiness ? {
        label: typeof revenue.segByBusiness.translatedLabel === "string" ? revenue.segByBusiness.translatedLabel : null,
        last: tvNumber(revenue.segByBusiness.lastValue),
        previous: tvNumber(revenue.segByBusiness.prevValue),
      } : null,
      region: revenue.segByRegion ? {
        label: typeof revenue.segByRegion.translatedLabel === "string" ? revenue.segByRegion.translatedLabel : null,
        last: tvNumber(revenue.segByRegion.lastValue),
        previous: tvNumber(revenue.segByRegion.prevValue),
      } : null,
    },
    financials: {
      currency: typeof financials?.initFinancialsQuotes?.fundamental_currency_code === "string"
        ? financials.initFinancialsQuotes.fundamental_currency_code.trim()
        : null,
      fiscalPeriod: typeof balance.fiscalPeriod === "string" ? balance.fiscalPeriod : null,
      totalAssets: tvNumber(balance.totalAssets),
      totalLiabilities: tvNumber(balance.totalLiabilities),
      freeCashFlow: tvNumber(cashFlow.freeCashFlow),
      operatingCashFlow: tvNumber(cashFlow.cashOperatingActivities),
      revenue: tvNumber(income.totalRevenue ?? revenue.revenue),
      netIncome: tvNumber(income.netIncome),
    },
  };
}

function mapYahooEarningsHistory(result) {
  const history = Array.isArray(result?.earningsHistory?.history) ? result.earningsHistory.history : [];
  return history.slice(-8).map((item) => ({
    period: typeof item.period === "string" ? item.period : "",
    date: rawValue(item.quarter) ?? rawValue(item.endDate) ?? null,
    actual: rawValue(item.epsActual) ?? null,
    estimate: rawValue(item.epsEstimate) ?? null,
    surprisePercent: rawValue(item.surprisePercent) ?? null,
  })).filter((item) => item.period || item.actual != null || item.estimate != null);
}

function safeTradingViewSymbol(symbol) {
  return /^[A-Z0-9_.:!/-]{1,40}$/i.test(symbol);
}

function toTradingViewSymbol(symbol) {
  if (symbol.includes(":")) return symbol;
  if (/^[A-Z]{3}_[A-Z]{3}$/.test(symbol)) return `FX_IDC:${symbol.replace("_", "")}`;
  return `IDX:${symbol}`;
}

function mapNewsItem(item) {
  if (!item || typeof item.title !== "string" || typeof item.id !== "string") return null;
  const published = Number(item.published);
  if (!Number.isFinite(published) || published <= 0) return null;
  return {
    id: item.id,
    title: item.title,
    published,
    source: typeof item.provider?.name === "string" ? item.provider.name : "TradingView",
    storyUrl: typeof item.storyPath === "string"
      ? item.storyPath.startsWith("http") ? item.storyPath : `https://www.tradingview.com${item.storyPath}`
      : null,
    paywall: item.paywall === true,
    symbols: Array.isArray(item.relatedSymbols)
      ? item.relatedSymbols.map((entry) => entry?.symbol).filter((value) => typeof value === "string")
      : [],
  };
}

async function tradingViewNews(symbol) {
  const url = new URL(TV_NEWS);
  url.searchParams.append("filter", "lang:en");
  url.searchParams.append("filter", `symbol:${symbol}`);
  url.searchParams.set("client", "web");
  url.searchParams.set("streaming", "true");
  url.searchParams.set("user_prostatus", "non_pro");
  const response = await cachedFetch(new Request(url), 300);
  if (!response.ok) throw new Error(`TradingView news returned ${response.status}`);
  const payload = await response.json();
  return (Array.isArray(payload?.items) ? payload.items : []).map(mapNewsItem).filter(Boolean);
}

async function collectNews(symbols) {
  const results = await Promise.allSettled(symbols.map((symbol) => tradingViewNews(symbol)));
  const byId = new Map();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const item of result.value) byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => b.published - a.published).slice(0, 50);
}

function rawValue(value) {
  return value && typeof value === "object" && "raw" in value ? value.raw : value;
}

function mapFundamentals(result) {
  if (!result) return null;
  const profile = result.summaryProfile || {};
  const price = result.price || {};
  const detail = result.summaryDetail || {};
  const stats = result.defaultKeyStatistics || {};
  const financial = result.financialData || {};
  const earnings = result.calendarEvents || {};
  return {
    profile: {
      website: profile.website ?? null,
      sector: profile.sector ?? null,
      industry: profile.industry ?? null,
      employees: rawValue(profile.fullTimeEmployees) ?? null,
      summary: profile.longBusinessSummary ?? null,
      ceo: null,
      location: null,
      founded: null,
      isin: null,
      currency: rawValue(price.currency) ?? null,
    },
    stats: {
      marketCap: rawValue(price.marketCap) ?? null,
      trailingPe: rawValue(detail.trailingPE) ?? null,
      dividendYield: rawValue(detail.dividendYield) ?? null,
      beta: rawValue(stats.beta) ?? rawValue(detail.beta) ?? null,
      eps: rawValue(stats.trailingEps) ?? null,
      sharesOutstanding: rawValue(stats.sharesOutstanding) ?? null,
      floatShares: null,
      targetPrice: rawValue(financial.targetMeanPrice) ?? null,
      returnOnEquity: rawValue(financial.returnOnEquity) ?? null,
      priceSales: null,
      revenue: null,
      netIncome: null,
    },
    earnings: {
      dates: (earnings.earnings?.earningsDate || []).map((item) => rawValue(item)).filter(Boolean),
      currency: rawValue(price.currency) ?? null,
      lastAmount: null,
      lastEstimate: null,
      lastSurprise: null,
      revenueLastAmount: null,
      revenueLastEstimate: null,
      estimate: null,
      revenueEstimate: null,
      history: mapYahooEarningsHistory(result),
    },
    dividends: {
      currency: rawValue(price.currency) ?? null,
      type: null,
      recentAmount: null,
      yield: rawValue(detail.dividendYield) ?? null,
      payoutRatio: null,
      retainedRatio: null,
      upcomingAmount: null,
      upcomingExDate: null,
    },
    revenueSegments: { currency: rawValue(price.currency) ?? null, business: null, region: null },
    financials: {
      currency: rawValue(price.currency) ?? null,
      fiscalPeriod: null,
      totalAssets: null,
      totalLiabilities: null,
      freeCashFlow: null,
      operatingCashFlow: null,
      revenue: null,
      netIncome: null,
    },
  };
}

async function symbolSnapshot(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL("/idx-symbols.json", request.url)));
  if (!response.ok) throw new Error("Missing /idx-symbols.json static asset");
  return [...parseSymbols(await response.text()), ...forexSnapshot()];
}

function oandaBase(env) {
  return env.OANDA_ENV === "live"
    ? "https://api-fxtrade.oanda.com"
    : "https://api-fxpractice.oanda.com";
}

function oandaStreamBase(env) {
  return env.OANDA_ENV === "live"
    ? "https://stream-fxtrade.oanda.com"
    : "https://stream-fxpractice.oanda.com";
}

function oandaHeaders(env) {
  return {
    authorization: `Bearer ${env.OANDA_API_TOKEN}`,
    accept: "application/json",
  };
}

function oandaGranularity(timeframe) {
  return {
    "1m": "M1",
    "5m": "M5",
    "15m": "M15",
    "30m": "M30",
    "1h": "H1",
    "4h": "H4",
    "1d": "D",
    "1w": "W",
    "1mo": "M",
  }[timeframe] || null;
}

function oandaInstrumentName(value) {
  return /^[A-Z]{3}_[A-Z]{3}$/.test(value) ? value : null;
}

async function oandaJson(path, env, params) {
  if (!env.OANDA_ACCOUNT_ID || !env.OANDA_API_TOKEN) throw new Error("OANDA secrets are not configured");
  const url = new URL(`${oandaBase(env)}${path}`);
  for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: oandaHeaders(env) });
  if (!response.ok) throw new Error(`OANDA returned ${response.status}`);
  return response.json();
}

function oandaSymbol(row) {
  const pipLocation = Number(row.pipLocation ?? -4);
  const tickSize = 10 ** pipLocation;
  const marginRate = Number(row.marginRate ?? 0.02);
  return {
    id: row.name,
    name: row.name,
    displayName: row.displayName || row.name.replace("_", "/"),
    category: "FOREX",
    contractSize: 1,
    tickSize,
    tickValue: tickSize,
    marginPercent: marginRate * 100,
    maxLeverage: marginRate > 0 ? 1 / marginRate : 1,
    commission: 0,
    swapLong: 0,
    swapShort: 0,
    tradingHoursStart: null,
    tradingHoursEnd: null,
    isActive: true,
  };
}

function oandaCandles(payload) {
  return (payload.candles || []).filter((candle) => candle.mid).map((candle) => ({
    time: Math.floor(new Date(candle.time).getTime() / 1000),
    open: Number(candle.mid.o),
    high: Number(candle.mid.h),
    low: Number(candle.mid.l),
    close: Number(candle.mid.c),
    volume: Number(candle.volume || 0),
  }));
}

function oandaPriceEvent(price) {
  const bid = Number(price.bids?.[0]?.price);
  const ask = Number(price.asks?.[0]?.price);
  if (!price.instrument || !Number.isFinite(bid) || !Number.isFinite(ask)) return null;
  const parsedTime = Date.parse(price.time || "");
  return { symbol: price.instrument, bid, ask, timestamp: Number.isFinite(parsedTime) ? parsedTime : Date.now() };
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method !== "GET") return json({ error: "GET required" }, { status: 405 });

  if (url.pathname === "/api/tradingview/ws") {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WebSocket upgrade required" }, { status: 426 });
    }
    try {
      return await proxyTradingViewWebSocket(request, url);
    } catch (error) {
      return new Response(`TradingView WebSocket proxy failed: ${String(error)}`, { status: 502 });
    }
  }

  if (url.pathname === "/api/idx/symbols" || url.pathname === "/api/market/symbols") {
    try {
      return json({ symbols: await symbolSnapshot(request, env) }, { headers: { "cache-control": "public, max-age=3600" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 500 });
    }
  }

  if (url.pathname === "/api/oanda/instruments") {
    try {
      const payload = await oandaJson(`/v3/accounts/${env.OANDA_ACCOUNT_ID}/instruments`, env);
      const symbols = (payload.instruments || [])
        .filter((instrument) => oandaInstrumentName(instrument.name))
        .map(oandaSymbol);
      return json({ symbols }, { headers: { "cache-control": "public, max-age=3600" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  const oandaCandleMatch = url.pathname.match(/^\/api\/oanda\/candles\/([^/]+)$/);
  if (oandaCandleMatch) {
    const instrument = oandaInstrumentName(decodeURIComponent(oandaCandleMatch[1]));
    const granularity = oandaGranularity(url.searchParams.get("timeframe") || "1d");
    if (!instrument || !granularity) return json({ error: "Invalid OANDA candle request" }, { status: 400 });
    try {
      const count = Math.min(Math.max(Number(url.searchParams.get("limit") || 500), 1), 5_000);
      const payload = await oandaJson(`/v3/instruments/${instrument}/candles`, env, { granularity, count, price: "M" });
      return json({ candles: oandaCandles(payload) });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  if (url.pathname === "/api/oanda/pricing") {
    const instruments = (url.searchParams.get("instruments") || "")
      .split(",").map(oandaInstrumentName).filter(Boolean).slice(0, 50).join(",");
    if (!instruments) return json({ error: "No valid OANDA instruments" }, { status: 400 });
    try {
      const payload = await oandaJson(`/v3/accounts/${env.OANDA_ACCOUNT_ID}/pricing`, env, { instruments });
      return json({ quotes: (payload.prices || []).map(oandaPriceEvent).filter(Boolean) });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  if (url.pathname === "/api/oanda/pricing/stream") {
    const instruments = (url.searchParams.get("instruments") || "")
      .split(",").map(oandaInstrumentName).filter(Boolean).slice(0, 50).join(",");
    if (!instruments) return json({ error: "No valid OANDA instruments" }, { status: 400 });
    if (!env.OANDA_ACCOUNT_ID || !env.OANDA_API_TOKEN) return json({ error: "OANDA secrets are not configured" }, { status: 503 });
    const upstream = new URL(`${oandaStreamBase(env)}/v3/accounts/${env.OANDA_ACCOUNT_ID}/pricing/stream`);
    upstream.searchParams.set("instruments", instruments);
    const response = await fetch(upstream, { headers: oandaHeaders(env) });
    if (!response.ok) return json({ error: `OANDA returned ${response.status}` }, { status: 502 });
    return new Response(response.body, { status: response.status, headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    } });
  }

  const candleMatch = url.pathname.match(/^\/api\/yahoo\/candles\/([^/]+)$/);
  if (candleMatch) {
    const symbol = decodeURIComponent(candleMatch[1]);
    if (!safeSymbol(symbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      const timeframe = url.searchParams.get("timeframe") || "1d";
      const interval = yahooInterval(timeframe);
      if (!interval) return json({ error: "Unsupported timeframe" }, { status: 400 });
      const params = { interval };
      if (url.searchParams.has("fromMs")) params.period1 = Math.floor(Number(url.searchParams.get("fromMs")) / 1000);
      if (url.searchParams.has("toMs")) params.period2 = Math.floor(Number(url.searchParams.get("toMs")) / 1000);
      if (!params.period1) params.range = yahooRange(timeframe);
      const payload = await yahooJson(symbol, params, 300);
      const sourceLimit = timeframe === "4h" ? Number(url.searchParams.get("limit") || 500) * 4 : Number(url.searchParams.get("limit") || 500);
      const parsed = parseCandles(payload, sourceLimit);
      const aggregated = timeframe === "4h" ? aggregateFourHour(parsed).slice(-2_000) : parsed;
      const candles = isInverseForex(symbol) ? invertCandles(aggregated) : aggregated;
      return json({ candles: candles.slice(-Math.min(Math.max(Number(url.searchParams.get("limit") || 500), 1), 2_000)) });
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
          quotes.push({
            symbol,
            price: isInverseForex(symbol) ? 1 / price : price,
            timestamp: (meta.regularMarketTime || Date.now() / 1000) * 1000,
          });
        }
      } catch {
        // One unavailable ticker should not block the rest of the watchlist.
      }
    }
    return json({ quotes });
  }

  if (url.pathname === "/api/news") {
    const scope = url.searchParams.get("scope") || "symbol";
    const requestedSymbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
    const tradingViewSymbol = requestedSymbol ? toTradingViewSymbol(requestedSymbol) : "";
    const symbols = scope === "macro"
      ? MACRO_NEWS_SYMBOLS
      : tradingViewSymbol && safeTradingViewSymbol(tradingViewSymbol)
        ? [tradingViewSymbol]
        : [];
    if (symbols.length === 0) return json({ error: "A valid symbol is required" }, { status: 400 });
    try {
      return json({ news: await collectNews(symbols) }, { headers: { "cache-control": "public, max-age=300" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  const technicalRatingMatch = url.pathname.match(/^\/api\/tradingview\/technicals\/([^/]+)$/);
  if (technicalRatingMatch) {
    const requestedSymbol = decodeURIComponent(technicalRatingMatch[1]).toUpperCase();
    const technicalSymbol = toTradingViewSymbol(requestedSymbol);
    if (!safeTradingViewSymbol(technicalSymbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      return json({ rating: await tradingViewTechnicalRating(technicalSymbol) }, { headers: { "cache-control": "public, max-age=60" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  const tradingViewOverviewMatch = url.pathname.match(/^\/api\/tradingview\/overview\/([^/]+)$/);
  if (tradingViewOverviewMatch) {
    const symbol = decodeURIComponent(tradingViewOverviewMatch[1]).toUpperCase();
    if (!safeSymbol(symbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      const slug = `IDX-${symbol}`;
      const [overview, financials] = await Promise.all([
        tradingViewJson(`${TV_SYMBOL_PAGE}/${slug}/`, 21_600),
        tradingViewJson(`${TV_SYMBOL_PAGE}/${slug}/financials-overview/`, 21_600),
      ]);
      const yahooEarnings = await yahooSummary(symbol, ["earningsHistory", "earningsTrend"], 21_600).catch(() => null);
      return json({ fundamentals: mapTradingViewFundamentals(overview, financials, yahooEarnings) }, { headers: { "cache-control": "public, max-age=21600" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  const descriptionMatch = url.pathname.match(/^\/api\/tradingview\/profile\/([^/]+)$/);
  if (descriptionMatch) {
    const symbol = decodeURIComponent(descriptionMatch[1]);
    if (!/^[A-Z0-9.-]{1,20}$/i.test(symbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      return json({ description: await tradingViewDescription(symbol) }, { headers: { "cache-control": "public, max-age=86400" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  const fundamentalsMatch = url.pathname.match(/^\/api\/yahoo\/fundamentals\/([^/]+)$/);
  if (fundamentalsMatch) {
    const symbol = decodeURIComponent(fundamentalsMatch[1]);
    if (!safeSymbol(symbol)) return json({ error: "Invalid symbol" }, { status: 400 });
    try {
      const result = await yahooSummary(
        symbol,
        ["summaryProfile", "price", "summaryDetail", "defaultKeyStatistics", "financialData", "calendarEvents"],
        21_600,
      );
      return json({ fundamentals: mapFundamentals(result) }, { headers: { "cache-control": "public, max-age=21600" } });
    } catch (error) {
      return json({ error: String(error) }, { status: 502 });
    }
  }

  return env.ASSETS.fetch(request);
}

export default { fetch: handle };
