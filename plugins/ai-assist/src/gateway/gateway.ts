import { getProvider, isValidModel } from "./registry";
import { createSseParser } from "./sse";
import type { ProviderEvent } from "./types";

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

export type GatewayDeps = {
  fetch: FetchLike;
  /** Applies to the first response and to every gap between streamed chunks. */
  timeoutMs: number;
  /** Test builds only: replaces every provider's base URL. */
  baseOverride?: string;
};

export type GatewaySendInput = {
  providerId: string;
  model: string;
  prompt: string;
  maxOutputTokens: number;
  /** Only placed in the provider's auth headers; scrubbed from every error message. */
  token: string;
  /** Required by providers with a user-set base URL (a local server); ignored by the rest. */
  base?: string;
  signal?: AbortSignal;
};

/** Text for the panel, or a note that one malformed stream event was dropped. */
export type GatewayChunk = { type: "text"; text: string } | { type: "dropped" };

export type GatewayErrorKind =
  "unknown-provider" | "invalid-input" | "timeout" | "aborted" | "http" | "network" | "provider";

export class GatewayError extends Error {
  constructor(
    readonly kind: GatewayErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

const MAX_ERROR_CHARS = 300;
const MAX_ERROR_BODY_CHARS = 4_096;

class TimeoutSignal extends Error {}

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
    // Not a JSON error body (often an HTML page): the status alone is shown.
  }
  return detail === "" ? `HTTP ${res.status}` : `HTTP ${res.status}: ${detail}`;
}

export type Gateway = {
  send(input: GatewaySendInput): AsyncGenerator<GatewayChunk, void, undefined>;
};

/**
 * The only way the plugin talks to a model. Callers name a provider and get text chunks back;
 * every provider difference stays in its adapter. Failures, the timeout and aborts are thrown as a
 * `GatewayError` whose message never contains the token or provider markup.
 */
export function createGateway(deps: GatewayDeps): Gateway {
  async function* send(input: GatewaySendInput): AsyncGenerator<GatewayChunk, void, undefined> {
    const fail = (kind: GatewayErrorKind, message: string) =>
      new GatewayError(kind, scrub(message, input.token));
    const provider = getProvider(input.providerId);
    if (!provider) throw fail("unknown-provider", `Unknown provider "${input.providerId}"`);
    if (!isValidModel(input.model)) throw fail("invalid-input", "Invalid model name");
    if (input.token === "" && !provider.tokenOptional) {
      throw fail("invalid-input", "Enter an API token first");
    }
    let base = provider.base;
    if (provider.userBase) {
      if (input.base === undefined || !provider.userBase.validate(input.base)) {
        throw fail("invalid-input", "Invalid base URL");
      }
      base = input.base;
    }
    base = deps.baseOverride ?? base;
    if (input.signal?.aborted) throw fail("aborted", "Stopped");

    const request = provider.buildRequest({
      prompt: input.prompt,
      model: input.model,
      maxOutputTokens: input.maxOutputTokens,
      token: input.token,
      base,
    });
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctl.abort(new TimeoutSignal()), deps.timeoutMs);
    };
    const onUserAbort = () => ctl.abort(new DOMException("Aborted", "AbortError"));
    input.signal?.addEventListener("abort", onUserAbort, { once: true });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

    const translate = (err: unknown): GatewayError => {
      if (err instanceof GatewayError) return err;
      if (ctl.signal.reason instanceof TimeoutSignal) {
        return fail(
          "timeout",
          `The provider did not respond within ${Math.round(deps.timeoutMs / 1000)} s`,
        );
      }
      if (ctl.signal.aborted) return fail("aborted", "Stopped");
      return fail("network", `Network error: ${err instanceof Error ? err.message : String(err)}`);
    };

    try {
      arm();
      let res: Response;
      try {
        res = await deps.fetch(request.url, {
          method: "POST",
          headers: request.headers,
          body: request.body,
          signal: ctl.signal,
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
          cache: "no-store",
        });
        if (!res.ok) throw fail("http", await httpError(res));
        if (!res.body) throw fail("http", "Empty response from the provider");
      } catch (err) {
        throw translate(err);
      }
      const sse = createSseParser();
      const utf8 = new TextDecoder();
      reader = res.body.getReader();
      // Returns true once the provider says the answer is complete.
      const handle = function* (events: ProviderEvent[]): Generator<GatewayChunk, boolean> {
        for (const ev of events) {
          if (ev.type === "error") throw fail("provider", ev.message);
          if (ev.type === "done") return true;
          yield ev;
        }
        return false;
      };
      for (;;) {
        arm();
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (err) {
          throw translate(err);
        }
        if (chunk.done) break;
        const events = sse.feed(utf8.decode(chunk.value, { stream: true }));
        if (yield* handle(events.flatMap((e) => provider.parseEvent(e)))) return;
      }
      const rest = [...sse.feed(utf8.decode()), ...sse.end()];
      yield* handle(rest.flatMap((e) => provider.parseEvent(e)));
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onUserAbort);
      void reader?.cancel().catch(() => undefined);
    }
  }
  return { send };
}
