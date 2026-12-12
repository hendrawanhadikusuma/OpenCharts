import { describe, expect, it, vi } from "vitest";
import { createYahooIdxAdapter } from "@/adapter/yahoo-idx";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Yahoo IDX adapter", () => {
  it("loads the proxy symbol snapshot and daily candles", async () => {
    const fetchImpl = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.endsWith("/idx/symbols")) {
        return Promise.resolve(
          response({ symbols: [{ name: "BBCA", isActive: true }, { name: "DEAD", isActive: false }] }),
        );
      }
      return Promise.resolve(
        response({ candles: [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }] }),
      );
    });
    const adapter = createYahooIdxAdapter({ baseUrl: "/api", fetchImpl });

    await expect(adapter.marketData.getSymbols()).resolves.toEqual([
      { name: "BBCA", isActive: true },
    ]);
    await expect(
      adapter.marketData.getCandles({ symbol: "BBCA", timeframe: "1d", limit: 10 }),
    ).resolves.toEqual([{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }]);
  });

  it("rejects unsupported timeframes", async () => {
    const adapter = createYahooIdxAdapter({ fetchImpl: vi.fn() });
    await expect(
      adapter.marketData.getCandles({ symbol: "BBCA", timeframe: "2h" }),
    ).rejects.toThrow("Unsupported Yahoo timeframe");
  });
});
