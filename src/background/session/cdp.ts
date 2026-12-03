import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";
import { createLimiter, LimiterOverflowError, type Limiter } from "./limiter";

export type CdpTarget =
  { tabId: number; sessionId?: string } | { targetId: string; sessionId?: string };

/** Minimal surface of chrome.debugger, so tests can fake it. */
export interface DebuggerApi {
  sendCommand(target: CdpTarget, method: string, params?: object): Promise<unknown>;
  onEvent(listener: (target: CdpTarget, method: string, params?: unknown) => void): () => void;
  onDetach(listener: (target: CdpTarget, reason: string) => void): () => void;
}

export class CdpError extends Error {
  readonly method: string;
  readonly code?: number;
  constructor(method: string, message: string, code?: number) {
    super(`${method}: ${message}`);
    this.name = "CdpError";
    this.method = method;
    if (code !== undefined) this.code = code;
  }
}

export class CdpTimeoutError extends CdpError {
  constructor(method: string, timeoutMs: number) {
    super(method, `timed out after ${timeoutMs} ms`);
    this.name = "CdpTimeoutError";
  }
}

export interface Cdp {
  send<M extends keyof ProtocolMapping.Commands>(
    target: CdpTarget,
    method: M,
    ...params: ProtocolMapping.Commands[M]["paramsType"]
  ): Promise<ProtocolMapping.Commands[M]["returnType"]>;
  on<E extends keyof ProtocolMapping.Events>(
    method: E,
    handler: (target: CdpTarget, params: ProtocolMapping.Events[E][0]) => void,
  ): () => void;
  onDetach(handler: (target: CdpTarget, reason: string) => void): () => void;
}

const DEFAULT_TIMEOUT_MS = 5000;
const MIN_BODY_CONCURRENCY = 2;

function isMessageObject(err: unknown): err is { message: string; code?: unknown } {
  return (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  );
}

// Chrome reports protocol errors as a message that may itself be a JSON `{code,message}` payload.
function toCdpError(method: string, err: unknown): CdpError {
  // Errors fall through to the string path so a JSON payload in their message is still parsed.
  if (!(err instanceof Error) && isMessageObject(err)) {
    return new CdpError(method, err.message, typeof err.code === "number" ? err.code : undefined);
  }
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "message" in parsed) {
      const { message, code } = parsed as { message: unknown; code?: unknown };
      return new CdpError(method, String(message), typeof code === "number" ? code : undefined);
    }
  } catch {
    // not JSON: use the raw message
  }
  return new CdpError(method, raw);
}

export interface CdpOptions {
  timeoutMs?: number;
  /** Called when an event handler throws; the remaining handlers still run. */
  onHandlerError?: (err: unknown, method: string) => void;
  /** Ceiling for body-fetch commands in flight per target (default 4); it adapts below that. */
  bodyConcurrency?: number;
  /** Body fetches queued beyond this are rejected instead of piling up (default 400). */
  bodyBacklog?: number;
}

// Only these bulk, capture-driven calls are limited; Fetch.* and setup commands must never queue.
const BODY_PRIORITY: Readonly<Record<string, number>> = {
  "Network.getRequestPostData": 1,
  "Network.getResponseBody": 0,
};

const targetKey = (t: CdpTarget): string =>
  `${"tabId" in t ? `t${t.tabId}` : t.targetId}/${t.sessionId ?? ""}`;

export function createCdp(api: DebuggerApi, opts: CdpOptions = {}): Cdp {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const bodyConcurrency = opts.bodyConcurrency ?? 4;
  const bodyBacklog = opts.bodyBacklog ?? 400;
  const onHandlerError =
    opts.onHandlerError ??
    ((err: unknown, method: string) => {
      console.error("[darpan] CDP handler error", method, err);
    });

  // AIMD: a timeout means Chrome is saturated, so halve the limit; creep back up on successes.
  let limit = bodyConcurrency;
  let successes = 0;
  const limiters = new Map<string, Limiter>();
  const handlers = new Map<string, Set<(target: CdpTarget, params: never) => void>>();
  let offEvents: (() => void) | undefined;

  // One chrome listener for all subscriptions; it exists only while someone is subscribed.
  const dispatch = (target: CdpTarget, name: string, params?: unknown): void => {
    const set = handlers.get(name);
    if (!set) return;
    for (const h of set) {
      try {
        h(target, params as never);
      } catch (err) {
        // one faulty handler must not break the others
        onHandlerError(err, name);
      }
    }
  };

  function sendNow(
    target: CdpTarget,
    method: string,
    arg: object | undefined,
    hold?: (p: Promise<unknown>) => void,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new CdpTimeoutError(method, timeoutMs)), timeoutMs);
      // Deferring the call folds a synchronous throw from sendCommand into the same rejection path.
      const raw = Promise.resolve().then(() => api.sendCommand(target, method, arg));
      // CDP cannot cancel: a timed-out call still occupies Chrome until it answers.
      hold?.(raw);
      raw.then(
        (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        (err: unknown) => {
          clearTimeout(timer);
          reject(toCdpError(method, err));
        },
      );
    });
  }

  function sendLimited(
    target: CdpTarget,
    method: string,
    arg: object | undefined,
    priority: number,
  ): Promise<unknown> {
    const key = targetKey(target);
    let limiter = limiters.get(key);
    if (!limiter) {
      // Idle limiters are dropped so closed tabs and detached children leave nothing behind.
      const created = createLimiter({
        limit,
        maxQueue: bodyBacklog,
        onIdle: () => {
          if (limiters.get(key) === created) limiters.delete(key);
        },
      });
      limiter = created;
      limiters.set(key, limiter);
    }
    const mine = limiter;
    return mine
      .run((hold) => sendNow(target, method, arg, hold), priority)
      .then(
        (r) => {
          adapt(true);
          return r;
        },
        (err: unknown) => {
          if (err instanceof CdpTimeoutError) adapt(false);
          throw err instanceof LimiterOverflowError ? new CdpError(method, err.message) : err;
        },
      );
  }

  function adapt(ok: boolean): void {
    const before = limit;
    if (!ok) {
      limit = Math.max(MIN_BODY_CONCURRENCY, Math.floor(limit / 2));
      successes = 0;
    } else if (limit < bodyConcurrency && ++successes >= limit * 4) {
      limit++;
      successes = 0;
    }
    if (limit !== before) for (const l of limiters.values()) l.setLimit(limit);
  }

  return {
    send(target, method, ...params) {
      const arg = params[0] as object | undefined;
      const priority = BODY_PRIORITY[method];
      return (
        priority === undefined
          ? sendNow(target, method, arg)
          : sendLimited(target, method, arg, priority)
      ) as never;
    },
    on(method, handler) {
      let set = handlers.get(method);
      if (!set) handlers.set(method, (set = new Set()));
      const h = handler as (target: CdpTarget, params: never) => void;
      set.add(h);
      offEvents ??= api.onEvent(dispatch);
      return () => {
        const cur = handlers.get(method);
        if (!cur?.delete(h)) return;
        if (cur.size === 0) handlers.delete(method);
        if (handlers.size === 0) {
          offEvents?.();
          offEvents = undefined;
        }
      };
    },
    onDetach(handler) {
      return api.onDetach(handler);
    },
  };
}
