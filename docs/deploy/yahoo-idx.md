# IDX via Yahoo

`VITE_ADAPTER=yahoo-idx` runs OpenCharts read-only against the same Cloudflare Worker that serves the app.

1. Keep `public/idx-symbols.json` in the repository. It is deployed as a static asset.
2. Deploy with `wrangler.jsonc`, which configures `dist` as Static Assets, binds it as `ASSETS`, and uses `cloudflare-yahoo-worker.js` as the Worker entrypoint.
3. Set `VITE_YAHOO_PROXY_URL=/api` and build with `VITE_ADAPTER=yahoo-idx`.

The `/api/idx/symbols` response contains the IDX snapshot plus the curated Yahoo
forex universe. Forex names use `BASE_QUOTE`, for example `USD_IDR` maps to
Yahoo's `IDR=X` chart ticker and `SGD_IDR` maps to `SGDIDR=X`. Inverse names
such as `SGD_USD` are included too, and search accepts both `SGDUSD` and
`SGD_USD`. The same Yahoo candle and quote routes serve both markets, so the
symbol search shows Indonesian equities and forex together.

The adapter supports Yahoo intervals from `1m` through `1mo`. Yahoo's `4h` view is aggregated from hourly candles. Historical requests are capped at 2,000 bars. Quote polling defaults to 60 seconds and reports Yahoo's delayed `regularMarketPrice` as both bid and ask.

For OANDA Practice forex, set `VITE_ADAPTER=oanda` and configure the Worker runtime secrets `OANDA_ENV`, `OANDA_ACCOUNT_ID`, and `OANDA_API_TOKEN`. The Worker proxies OANDA candles and its pricing stream without exposing the token to the browser.

Use `VITE_ADAPTER=hybrid` to expose the IDX Yahoo universe and TradingView FX in one deployment. TradingView supplies FX history and live quotes; Yahoo FX remains the fallback when a TradingView request fails. The Worker proxies the TradingView WebSocket at `/api/tradingview/ws`, so the browser stays same-origin and does not need `wss://data.tradingview.com` in `connect-src`. Use `VITE_ADAPTER=oanda` separately when OANDA Practice is required.

Refresh the JSON snapshot from an IDX-approved export or licensed data source, then redeploy. Yahoo can omit suspended, renamed, or newly listed IDX symbols, so the Worker returns the IDX snapshot and lets individual Yahoo requests fail independently.
