import { describe, expect, it, vi } from "vitest";
import { createOandaAdapter } from "@/adapter/oanda";

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("OANDA adapter", () => {
  it("maps instruments and candles through the proxy", async () => {
    const fetchImpl = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.endsWith("/oanda/instruments")) {
        return Promise.resolve(response({ symbols: [{ name: "EUR_USD", isActive: true }] }));
      }
      return Promise.resolve(response({ candles: [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 4 }] }));
    });
    const adapter = createOandaAdapter({ baseUrl: "/api", fetchImpl });
    await expect(adapter.marketData.getSymbols()).resolves.toEqual([{ name: "EUR_USD", isActive: true }]);
    await expect(adapter.marketData.getCandles({ symbol: "EUR_USD", timeframe: "1h", limit: 5 })).resolves.toEqual([
      { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 4 },
    ]);
  });

  it("maps an OANDA quote to bid and ask", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(response({ quotes: [{ symbol: "EUR_USD", bid: 1.1, ask: 1.1002, timestamp: 123 }] })),
    );
    const adapter = createOandaAdapter({ fetchImpl });
    await expect(adapter.marketData.getQuote?.("EUR_USD")).resolves.toEqual({
      symbol: "EUR_USD",
      bid: 1.1,
      ask: 1.1002,
      timestamp: 123,
    });
  });
});
