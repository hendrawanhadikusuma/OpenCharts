import { afterEach, describe, expect, it, vi } from "vitest";
import { getTechnicalRating } from "@/services/technicals";

describe("technical rating service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loads the proxy rating for a symbol", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ rating: { symbol: "IDX:BNGA", overall: -0.33 } }), { status: 200 }),
    );

    const result = await getTechnicalRating("BNGA");

    expect(result?.overall).toBe(-0.33);
    expect(fetchMock).toHaveBeenCalledWith("/api/tradingview/technicals/BNGA");
  });
});
