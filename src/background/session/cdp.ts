import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";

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
}

export function createCdp(api: DebuggerApi, opts: CdpOptions = {}): Cdp {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const onHandlerError =
    opts.onHandlerError ??
    ((err: unknown, method: string) => {
      console.error("[darpan] CDP handler error", method, err);
    });

  return {
    send(target, method, ...params) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new CdpTimeoutError(method, timeoutMs)), timeoutMs);
        const arg = params[0] as object | undefined;
        // Deferring the call folds a synchronous throw from sendCommand into the same rejection path.
        Promise.resolve()
          .then(() => api.sendCommand(target, method, arg))
          .then(
            (result) => {
              clearTimeout(timer);
              resolve(result as never);
            },
            (err: unknown) => {
              clearTimeout(timer);
              reject(toCdpError(method, err));
            },
          );
      });
    },
    on(method, handler) {
      return api.onEvent((target, name, params) => {
        if (name !== method) return;
        try {
          handler(target, params as never);
        } catch (err) {
          // one faulty handler must not break the others
          onHandlerError(err, method);
        }
      });
    },
    onDetach(handler) {
      return api.onDetach(handler);
    },
  };
}
