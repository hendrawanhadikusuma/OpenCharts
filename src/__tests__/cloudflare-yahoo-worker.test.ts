import { afterEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error The Cloudflare Worker entrypoint is plain JavaScript.
import worker from "../../docs/deploy/cloudflare-yahoo-worker.js";

type UpstreamResponse = { status: number; webSocket: unknown };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function websocketRequest(path = "/api/tradingview/ws?from=www.tradingview.com/chart/&date=2026-12-20") {
  return new Request(`https://opencharts.example${path}`, {
    headers: {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "User-Agent": "test-agent",
    },
  });
}

describe("Cloudflare TradingView WebSocket proxy", () => {
  it("uses an HTTPS upstream fetch and returns the accepted WebSocket response", async () => {
    const upstream = { status: 101, webSocket: { id: "upstream" } };
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<UpstreamResponse>>();
    fetchMock.mockResolvedValue(upstream);
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(websocketRequest(), {});

    expect(response).toBe(upstream);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    if (!call) throw new Error("Expected upstream fetch call");
    const [url, init] = call;
    expect(init).toBeDefined();
    if (!init) throw new Error("Expected upstream fetch init");
    expect(url).toBeInstanceOf(URL);
    expect(url.toString()).toBe("https://data.tradingview.com/socket.io/websocket?from=www.tradingview.com/chart/&date=2026-12-20");
    expect(init.headers).toMatchObject({
      Upgrade: "websocket",
      Origin: "https://www.tradingview.com",
      Referer: "https://www.tradingview.com/",
      "User-Agent": "test-agent",
    });
  });

  it("rejects upstream failures without exposing an arbitrary proxy target", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<UpstreamResponse>>();
    fetchMock.mockResolvedValue({ status: 403, webSocket: null });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      websocketRequest("/api/tradingview/ws?target=https%3A%2F%2Fevil.example%2Fws&host=evil.example"),
      {},
    );

    expect(response.status).toBe(502);
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    if (!call) throw new Error("Expected upstream fetch call");
    expect(String(call[0])).toBe("https://data.tradingview.com/socket.io/websocket?target=https%3A%2F%2Fevil.example%2Fws&host=evil.example");
  });

  it("requires a WebSocket upgrade", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(new Request("https://opencharts.example/api/tradingview/ws"), {});

    expect(response.status).toBe(426);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
