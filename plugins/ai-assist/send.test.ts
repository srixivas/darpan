import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendToProvider, type FetchLike, type SendInput } from "./send";
import type { StreamOutput } from "./stream";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

function input(
  fetch: FetchLike,
  over: Partial<SendInput> = {},
): SendInput & { out: StreamOutput[] } {
  const out: StreamOutput[] = [];
  return {
    out,
    fetch,
    provider: "openai",
    request: {
      url: "https://api.openai.com/v1/chat/completions",
      headers: { authorization: "Bearer tok-SECRET" },
      body: "{}",
    },
    token: "tok-SECRET",
    timeoutMs: 1_000,
    onOutput: (o) => out.push(o),
    ...over,
  };
}

const hanging: FetchLike = (_url, init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  });

describe("sendToProvider", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("streams text and finishes", async () => {
    const fetch: FetchLike = async () =>
      new Response(
        streamOf(['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n', "data: [DONE]\n\n"]),
        {
          status: 200,
        },
      );
    const i = input(fetch);
    expect(await sendToProvider(i)).toEqual({ status: "done" });
    expect(i.out).toContainEqual({ type: "text", text: "hi" });
  });

  it("sends without cookies, referrer or redirects", async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(streamOf([]), { status: 200 }));
    await sendToProvider(input(fetch));
    const init = fetch.mock.calls[0]?.[1];
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
  });

  it("aborts a provider that never responds after the timeout", async () => {
    const i = input(hanging);
    const p = sendToProvider(i);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await p).toEqual({
      status: "error",
      message: "The provider did not respond within 1 s",
    });
  });

  it("aborts a stream that stalls after the first chunk", async () => {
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
    const i = input(fetch);
    const p = sendToProvider(i);
    await vi.advanceTimersByTimeAsync(1_001);
    expect((await p).status).toBe("error");
    expect(i.out).toContainEqual({ type: "text", text: "a" });
  });

  it("reports a user abort as aborted", async () => {
    const ctl = new AbortController();
    const p = sendToProvider(input(hanging, { signal: ctl.signal }));
    ctl.abort();
    expect(await p).toEqual({ status: "aborted" });
  });

  it("turns HTTP errors into a message without the token or markup", async () => {
    const fetch: FetchLike = async () =>
      new Response(
        JSON.stringify({ error: { message: "Incorrect API key provided: tok-SECRET" } }),
        {
          status: 401,
        },
      );
    const res = await sendToProvider(input(fetch));
    expect(res).toEqual({
      status: "error",
      message: "HTTP 401: Incorrect API key provided: <token>",
    });
    const html: FetchLike = async () =>
      new Response("<html><b>bad gateway</b></html>", { status: 502 });
    expect(await sendToProvider(input(html))).toEqual({ status: "error", message: "HTTP 502" });
  });

  it("turns network failures into an error state", async () => {
    const fetch: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await sendToProvider(input(fetch))).toEqual({
      status: "error",
      message: "Network error: Failed to fetch",
    });
  });

  it("stops on a stream error event", async () => {
    const fetch: FetchLike = async () =>
      new Response(streamOf(['data: {"error":{"message":"bad tok-SECRET"}}\n\n']), { status: 200 });
    expect(await sendToProvider(input(fetch))).toEqual({ status: "error", message: "bad <token>" });
  });
});
