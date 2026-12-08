import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GatewayError,
  createGateway,
  type FetchLike,
  type GatewayChunk,
  type GatewaySendInput,
} from "./gateway";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

const hanging: FetchLike = (_url, init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  });

const INPUT: GatewaySendInput = {
  providerId: "openai",
  model: "m-1",
  prompt: "hi",
  maxOutputTokens: 10,
  token: "tok-SECRET",
};

async function collect(
  fetch: FetchLike,
  over: Partial<GatewaySendInput> = {},
  deps: { baseOverride?: string } = {},
): Promise<{ chunks: GatewayChunk[]; error: GatewayError | null }> {
  const gw = createGateway({ fetch, timeoutMs: 1_000, ...deps });
  const chunks: GatewayChunk[] = [];
  try {
    for await (const c of gw.send({ ...INPUT, ...over })) chunks.push(c);
    return { chunks, error: null };
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    return { chunks, error: err };
  }
}

const ok =
  (chunks: string[]): FetchLike =>
  async () =>
    new Response(streamOf(chunks), { status: 200 });

describe("gateway", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("streams text chunks and stops at done", async () => {
    const res = await collect(
      ok([
        'data: {"choices":[{"delta":{"content":"a"}}]}\n\n',
        "data: [DONE]\n\n",
        'data: {"choices":[{"delta":{"content":"after"}}]}\n\n',
      ]),
    );
    expect(res).toEqual({ chunks: [{ type: "text", text: "a" }], error: null });
  });

  it("passes dropped-event notes through", async () => {
    const res = await collect(ok(["data: {bad\n\n"]));
    expect(res.chunks).toEqual([{ type: "dropped" }]);
  });

  it("rejects an unknown provider without fetching", async () => {
    const fetch = vi.fn<FetchLike>();
    const res = await collect(fetch, { providerId: "nope" });
    expect(res.error?.kind).toBe("unknown-provider");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects bad input without fetching", async () => {
    const fetch = vi.fn<FetchLike>();
    expect((await collect(fetch, { model: "a b" })).error?.kind).toBe("invalid-input");
    expect((await collect(fetch, { token: "" })).error?.kind).toBe("invalid-input");
    const local = { providerId: "local", token: "" };
    expect((await collect(fetch, local)).error?.kind).toBe("invalid-input");
    expect((await collect(fetch, { ...local, base: "http://example.com:1/v1" })).error?.kind).toBe(
      "invalid-input",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends a local request to the given base without a token", async () => {
    const fetch = vi.fn<FetchLike>(ok([]));
    await collect(fetch, { providerId: "local", token: "", base: "http://127.0.0.1:1234/v1" });
    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:1234/v1/chat/completions");
  });

  it("sends without cookies, referrer or redirects", async () => {
    const fetch = vi.fn<FetchLike>(ok([]));
    await collect(fetch);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
  });

  it("uses the test base override when given", async () => {
    const fetch = vi.fn<FetchLike>(ok([]));
    await collect(fetch, {}, { baseOverride: "http://127.0.0.1:9" });
    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9/v1/chat/completions");
  });

  it("times out a provider that never responds", async () => {
    const p = collect(hanging);
    await vi.advanceTimersByTimeAsync(1_001);
    const res = await p;
    expect(res.error?.kind).toBe("timeout");
    expect(res.error?.message).toBe("The provider did not respond within 1 s");
  });

  it("times out a stream that stalls after the first chunk", async () => {
    const fetch: FetchLike = async (_u, init) =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'),
            );
            init.signal.addEventListener("abort", () => c.error(init.signal.reason));
          },
        }),
        { status: 200 },
      );
    const p = collect(fetch);
    await vi.advanceTimersByTimeAsync(1_001);
    const res = await p;
    expect(res.chunks).toEqual([{ type: "text", text: "a" }]);
    expect(res.error?.kind).toBe("timeout");
  });

  it("ends an answer that streams past the overall deadline", async () => {
    const fetch: FetchLike = async (_u, init) =>
      new Response(
        new ReadableStream({
          start(c) {
            const enc = new TextEncoder();
            // A chunk every 500 ms keeps the idle timer happy but never finishes.
            const tick = setInterval(
              () => c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"."}}]}\n\n')),
              500,
            );
            init.signal.addEventListener("abort", () => {
              clearInterval(tick);
              c.error(init.signal.reason);
            });
          },
        }),
        { status: 200 },
      );
    const gw = createGateway({ fetch, timeoutMs: 1_000, deadlineMs: 5_000 });
    const p = (async () => {
      try {
        for await (const _ of gw.send(INPUT)) void _;
        return null;
      } catch (err) {
        return err as GatewayError;
      }
    })();
    await vi.advanceTimersByTimeAsync(5_001);
    const err = await p;
    expect(err?.kind).toBe("timeout");
    expect(err?.message).toBe("The answer took longer than 5 s");
  });

  it("drops an oversized event and keeps streaming", async () => {
    const huge = `data: ${"x".repeat(1_100_000)}\n\n`;
    const res = await collect(ok([huge, 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n']));
    expect(res.chunks).toEqual([{ type: "dropped" }, { type: "text", text: "ok" }]);
  });

  it("reports a user abort", async () => {
    const ctl = new AbortController();
    const p = collect(hanging, { signal: ctl.signal });
    ctl.abort();
    expect((await p).error?.kind).toBe("aborted");
    const pre = new AbortController();
    pre.abort();
    expect((await collect(vi.fn<FetchLike>(), { signal: pre.signal })).error?.kind).toBe("aborted");
  });

  it("turns HTTP errors into messages without the token or markup", async () => {
    const json: FetchLike = async () =>
      new Response(JSON.stringify({ error: { message: "Incorrect API key: tok-SECRET" } }), {
        status: 401,
      });
    const res = await collect(json);
    expect(res.error?.kind).toBe("http");
    expect(res.error?.message).toBe("HTTP 401: Incorrect API key: <token>");
    const html: FetchLike = async () =>
      new Response("<html><b>bad gateway</b></html>", { status: 502 });
    expect((await collect(html)).error?.message).toBe("HTTP 502");
  });

  it("turns network failures and stream errors into typed errors", async () => {
    const down: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect((await collect(down)).error).toMatchObject({
      kind: "network",
      message: "Network error: Failed to fetch",
    });
    const res = await collect(ok(['data: {"error":{"message":"bad tok-SECRET"}}\n\n']));
    expect(res.error).toMatchObject({ kind: "provider", message: "bad <token>" });
  });

  it("never yields markup from an HTML body served with 200", async () => {
    const res = await collect(ok(["<!doctype html><html><body><h1>hi</h1></body></html>\n"]));
    expect(res.chunks.filter((c) => c.type === "text")).toEqual([]);
  });
});
