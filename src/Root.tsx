import { lazy, Suspense, useEffect, useState } from "react";
import { createDemoAdapter } from "./adapter/demo.ts";
import { createYahooIdxAdapter } from "./adapter/yahoo-idx.ts";
import { createOandaAdapter } from "./adapter/oanda.ts";
import { createHybridAdapter } from "./adapter/hybrid.ts";
import { createTradingViewAdapter } from "./adapter/tradingview.ts";
import { OpenChartsProvider } from "./adapter/provider.tsx";
import type { OpenChartsAdapter } from "./adapter/types.ts";
import { chooseAdapter } from "./adapterChoice.ts";
import { Terminal } from "./terminal/Terminal.tsx";

/**
 * The hosted app's root.
 *
 * Deliberately what an integrator would write: install an adapter, render the
 * terminal. Everything else — query cache, market-data stream, notifications,
 * error boundary — comes from `<OpenChartsProvider>`.
 *
 * Which backend runs is chosen at build time:
 *  - `VITE_ADAPTER=hyperliquid`, or no `VITE_ADAPTER` with `VITE_HL_BUILDER_ADDRESS`
 *    set: the Hyperliquid broker (live markets, real wallet, real orders).
 *  - `VITE_ADAPTER=binance`: the live-market-data example from examples/binance-adapter.
 *  - `VITE_ADAPTER=yahoo-idx`: read-only IDX symbols and delayed Yahoo quotes via a proxy.
 *  - `VITE_ADAPTER=oanda`: OANDA Practice forex prices via the same proxy.
 *  - `VITE_ADAPTER=hybrid`: Yahoo IDX plus TradingView FX, with Yahoo fallback.
 *  - `VITE_ADAPTER=tradingview`: experimental FX_IDC history and WebSocket quotes.
 *  - `VITE_ADAPTER=demo`, or nothing configured: the bundled demo data.
 *
 * The Hyperliquid and Binance code is loaded lazily, so neither reaches the
 * default (demo) bundle.
 */

const choice = chooseAdapter(import.meta.env);

const HyperliquidApp = lazy(() => import("./hyperliquid/ui/HyperliquidApp.tsx"));

function Loading() {
  return (
    <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
      Loading…
    </div>
  );
}

function BinanceOrDemo() {
  const wantsBinance = choice === "binance";
  const wantsYahooIdx = choice === "yahoo-idx";
  const wantsOanda = choice === "oanda";
  const wantsHybrid = choice === "hybrid";
  const wantsTradingView = choice === "tradingview";
  const [adapter, setAdapter] = useState<OpenChartsAdapter | null>(() => {
    if (wantsYahooIdx) {
      const quotePollMs = Number(import.meta.env.VITE_YAHOO_QUOTE_POLL_MS);
      return createYahooIdxAdapter({
        baseUrl: import.meta.env.VITE_YAHOO_PROXY_URL,
        quotePollMs: Number.isFinite(quotePollMs) && quotePollMs > 0 ? quotePollMs : undefined,
      });
    }
    if (wantsOanda) return createOandaAdapter({ baseUrl: import.meta.env.VITE_YAHOO_PROXY_URL });
    if (wantsHybrid) {
      return createHybridAdapter({
        yahoo: createYahooIdxAdapter({
          baseUrl: import.meta.env.VITE_YAHOO_PROXY_URL,
          quotePollMs: Number(import.meta.env.VITE_YAHOO_QUOTE_POLL_MS) || undefined,
        }).marketData,
        tradingView: createTradingViewAdapter().marketData,
      });
    }
    if (wantsTradingView) {
      const configuredSymbols = import.meta.env.VITE_TRADINGVIEW_SYMBOLS
        ?.split(",")
        .map((symbol: string) => symbol.trim())
        .filter(Boolean);
      return createTradingViewAdapter({ symbols: configuredSymbols });
    }
    return wantsBinance ? null : createDemoAdapter();
  });

  useEffect(() => {
    if (!wantsBinance) return;
    import("../examples/binance-adapter/binance-adapter.ts")
      .then(({ createBinancePaperAdapter }) => createBinancePaperAdapter())
      .then(setAdapter)
      .catch((err: unknown) => {
        console.error("[opencharts] failed to load the Binance adapter; using the demo", err);
        setAdapter(createDemoAdapter());
      });
  }, [wantsBinance]);

  if (!adapter) return null;
  return (
    <OpenChartsProvider adapter={adapter}>
      <Terminal />
    </OpenChartsProvider>
  );
}

export function Root() {
  if (choice === "hyperliquid") {
    return (
      <Suspense fallback={<Loading />}>
        <HyperliquidApp />
      </Suspense>
    );
  }
  return <BinanceOrDemo />;
}
