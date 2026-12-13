import { afterEach, describe, expect, it, vi } from "vitest";
import { getFundamentals } from "@/services/fundamentals";

describe("fundamentals service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prefers the TradingView overview route", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        fundamentals: {
          profile: { sector: "Finance", industry: "Major Banks", employees: 10 },
          stats: { marketCap: 100, trailingPe: 6.5 },
          earnings: { dates: [] },
          dividends: { recentAmount: 53.59, yield: 0.1011 },
          revenueSegments: { business: null, region: null },
          financials: { fiscalPeriod: "2026-Q3" },
        },
      }), { status: 200 }),
    );

    const result = await getFundamentals("TEST-TV");

    expect(result?.stats.trailingPe).toBe(6.5);
    expect(result?.dividends.recentAmount).toBe(53.59);
    expect(fetchMock).toHaveBeenCalledWith("/api/tradingview/overview/TEST-TV?v=2");
  });
});
