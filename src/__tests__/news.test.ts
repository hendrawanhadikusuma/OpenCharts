import { afterEach, describe, expect, it, vi } from "vitest";
import { getNews } from "@/services/news";

describe("news service", () => {
  afterEach(() => vi.restoreAllMocks());

  it("loads and normalizes a symbol feed through the Worker route", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ news: [{ id: "1", title: "PTBA headline" }] }), { status: 200 }),
    );

    const result = await getNews({ symbol: "PTBA" });

    expect(result).toEqual([{ id: "1", title: "PTBA headline" }]);
    expect(fetchMock).toHaveBeenCalledWith("/api/news?scope=symbol&symbol=PTBA");
  });
});
