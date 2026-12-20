import { describe, expect, it } from "vitest";
import { FOREX_SYMBOLS } from "@/adapter/forex-symbols";
import { encodeTradingViewFrame, TradingViewFrameDecoder } from "@/adapter/tradingview";

describe("TradingView protocol framing", () => {
  it("decodes partial frames and heartbeat payloads", () => {
    const decoder = new TradingViewFrameDecoder();
    const first = encodeTradingViewFrame('{"m":"series_completed"}');
    const second = encodeTradingViewFrame("~h~123");

    expect(decoder.push(first.slice(0, 5))).toEqual([]);
    expect(decoder.push(first.slice(5) + second)).toEqual([
      '{"m":"series_completed"}',
      "~h~123",
    ]);
  });

  it("includes TradingView IDR pairs in the default catalog", () => {
    expect(FOREX_SYMBOLS).toHaveLength(88);
    expect(FOREX_SYMBOLS).toEqual(expect.arrayContaining([
      "USD_IDR",
      "IDR_USD",
      "SGD_IDR",
      "IDR_SGD",
      "SGD_USD",
      "USD_SGD",
    ]));
  });
});
