import type { ProviderId, ProviderRequest } from "./providers";
import { createStreamDecoder, type StreamOutput } from "./stream";

type FetchInit = {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
  credentials: "omit";
  redirect: "error";
  referrerPolicy: "no-referrer";
  cache: "no-store";
};

export type FetchLike = (url: string, init: FetchInit) => Promise<Response>;

export type SendInput = {
  fetch: FetchLike;
  provider: ProviderId;
  request: ProviderRequest;
  /** Only used to scrub it out of any error text. */
  token: string;
  /** Applies to the first response and to every gap between streamed chunks. */
  timeoutMs: number;
  signal?: AbortSignal;
  onOutput: (out: StreamOutput) => void;
};

export type SendResult =
  { status: "done" } | { status: "aborted" } | { status: "error"; message: string };

const MAX_ERROR_CHARS = 300;
const MAX_ERROR_BODY_CHARS = 4_096;

class TimeoutError extends Error {}

function scrub(text: string, token: string): string {
  const clean = token === "" ? text : text.split(token).join("<token>");
  return clean.length > MAX_ERROR_CHARS ? `${clean.slice(0, MAX_ERROR_CHARS)}...` : clean;
}

async function httpError(res: Response): Promise<string> {
  let detail = "";
  try {
    const text = (await res.text()).slice(0, MAX_ERROR_BODY_CHARS);
    const parsed: unknown = JSON.parse(text);
    const err = (parsed as { error?: { message?: unknown } } | null)?.error;
    if (typeof err?.message === "string") detail = err.message;
  } catch {
    // Not a JSON error body (often an HTML page): show the status only.
  }
  return detail === "" ? `HTTP ${res.status}` : `HTTP ${res.status}: ${detail}`;
}

/**
 * Sends one prompt and streams the reply through `onOutput`. Never throws: every failure, the
 * timeout and a user abort become a result the panel shows.
 */
export async function sendToProvider(input: SendInput): Promise<SendResult> {
  const ctl = new AbortController();
  const seconds = Math.round(input.timeoutMs / 1000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(new TimeoutError()), input.timeoutMs);
  };
  const onUserAbort = () => ctl.abort(new DOMException("Aborted", "AbortError"));
  if (input.signal?.aborted) return { status: "aborted" };
  input.signal?.addEventListener("abort", onUserAbort, { once: true });
  const fail = (message: string): SendResult => ({
    status: "error",
    message: scrub(message, input.token),
  });

  try {
    arm();
    const res = await input.fetch(input.request.url, {
      method: "POST",
      headers: input.request.headers,
      body: input.request.body,
      signal: ctl.signal,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    if (!res.ok) return fail(await httpError(res));
    if (!res.body) return fail("Empty response from the provider");
    const decoder = createStreamDecoder(input.provider);
    const utf8 = new TextDecoder();
    const reader = res.body.getReader();
    const emit = (outs: StreamOutput[]): SendResult | null => {
      for (const out of outs) {
        if (out.type === "error") return fail(out.message);
        input.onOutput(out);
        if (out.type === "done") return { status: "done" };
      }
      return null;
    };
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      const stop = emit(decoder.feed(utf8.decode(value, { stream: true })));
      if (stop) {
        void reader.cancel().catch(() => undefined);
        return stop;
      }
    }
    return emit(decoder.feed(utf8.decode())) ?? emit(decoder.end()) ?? { status: "done" };
  } catch (err) {
    if (ctl.signal.reason instanceof TimeoutError) {
      return fail(`The provider did not respond within ${seconds} s`);
    }
    if (ctl.signal.aborted) return { status: "aborted" };
    return fail(`Network error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onUserAbort);
  }
}
