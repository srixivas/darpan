import type { Protocol } from "devtools-protocol";
import { COMPRESSED_NOT_LOADED } from "../../shared/lazy-body";
import { CdpTimeoutError, type Cdp, type CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import {
  bytesToBase64,
  getHeader,
  getHeaders,
  utf8Encode,
  type Body,
  type Header,
} from "../../shared/http";
import type { HttpResponse } from "../../shared/http";
import { pausedId, toPausedItem } from "./paused";
import type { PausedItem } from "./types";

export const MAX_BODY_BYTES = 10 * 1024 * 1024;
const READ_TIMEOUT_MS = 5000;
const STREAM_TYPES = /^\s*(text\/event-stream|multipart\/x-mixed-replace)\b/i;
const STREAM_RESOURCES: ReadonlySet<string> = new Set(["EventSource", "Media", "WebSocket"]);

export const LOADING = "loading";
export const STREAMING = "streaming response — body not loaded";
export const COMPRESSED_UNKNOWN = COMPRESSED_NOT_LOADED;
export const SET_COOKIE_NOTE =
  "Cookies from this response were already stored by Chrome before it paused; Set-Cookie isn't shown in the editable headers.";
export const REDIRECT_NOTE =
  "Chrome follows the original redirect: edits apply only when the status is changed to a non-3xx code.";

export const isRedirect = (r: HttpResponse): boolean =>
  r.status >= 300 && r.status < 400 && getHeader(r.headers, "Location") !== undefined;

/** The response stage reuses the Fetch requestId of its request (P1 Probe 7), so the id is suffixed. */
export const responseId = (sessionId: string | undefined, fetchRequestId: string): string =>
  `${pausedId(sessionId, fetchRequestId)}:response`;

/** Response-stage pause → queue item; the body is loaded separately (see loadResponseBody). */
export function toResponseItem(
  target: CdpTarget,
  p: Protocol.Fetch.RequestPausedEvent,
  pausedAt: number,
  setCookies?: string[],
): PausedItem {
  const response: HttpResponse = {
    status: p.responseStatusCode ?? 0,
    statusText: p.responseStatusText ?? "",
    httpVersion: "HTTP/1.1",
    headers: (p.responseHeaders ?? []).map((h) => ({ name: h.name, value: h.value })),
  };
  const redirect = isRedirect(response);
  // getResponseBody fails for redirects (P1 Probe 5), so it is never asked for.
  if (!redirect) response.body = { base64: "", unavailable: LOADING };
  const item: PausedItem = {
    ...toPausedItem(target, p, pausedAt),
    id: responseId(target.sessionId, p.requestId),
    stage: "response",
    response,
    notes: redirect ? [SET_COOKIE_NOTE, REDIRECT_NOTE] : [SET_COOKIE_NOTE],
  };
  if (redirect) item.redirect = true;
  if (setCookies && setCookies.length > 0) item.setCookies = setCookies;
  return item;
}

/** Whether Content-Encoding says the body crosses the wire compressed. */
export function isCompressed(headers: readonly Header[]): boolean {
  return getHeaders(headers, "Content-Encoding")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().toLowerCase())
    .some((value) => value !== "" && value !== "identity");
}

export function skipBodyReadReason(
  headers: readonly Header[],
  resourceType: string,
  maxBytes = MAX_BODY_BYTES,
  readCompressed = false,
): string | null {
  if (STREAM_RESOURCES.has(resourceType)) return STREAMING;
  if (getHeaders(headers, "Content-Type").some((value) => STREAM_TYPES.test(value))) {
    return STREAMING;
  }
  const oversized = getHeaders(headers, "Content-Length")
    .map((value) => Number(value))
    .find((length) => length > maxBytes);
  if (oversized !== undefined) return `too large to edit (${oversized} bytes)`;
  // getResponseBody materializes the whole decoded body, whatever Content-Length (the encoded size)
  // says, so a compressed body is read only when asked for: by the user, or by marking it.
  if (!readCompressed && isCompressed(headers)) return COMPRESSED_UNKNOWN;
  return null;
}

/**
 * Why the body must not be read at all. A read on a body that never ends can't be cancelled and
 * leaves the request undeliverable by any continue (P3b Q7), so streams are never read; nor is a
 * compressed body unless `readCompressed`. Headers and status stay editable.
 */
export function skipReadReason(
  item: PausedItem,
  maxBytes = MAX_BODY_BYTES,
  readCompressed = false,
): string | null {
  return skipBodyReadReason(
    item.response?.headers ?? [],
    item.resourceType,
    maxBytes,
    readCompressed,
  );
}

export type BodyRead = { body: Body; stuck: boolean };

export function base64ByteLength(base64: string): number {
  if (base64.length === 0) return 0;
  return Math.floor((base64.length * 3) / 4) - (base64.match(/=+$/)?.[0].length ?? 0);
}

/**
 * The decoded body (Chrome removes Content-Encoding, P1 Probe 5), or why it is unavailable.
 * `stuck` means the read did not finish in time and is still pending in Chrome.
 */
export async function readFetchResponseBody(
  cdp: Pick<Cdp, "send">,
  target: CdpTarget,
  requestId: string,
  opts: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<BodyRead> {
  const maxBytes = opts.maxBytes ?? MAX_BODY_BYTES;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new CdpTimeoutError("Fetch.getResponseBody", opts.timeoutMs ?? READ_TIMEOUT_MS)),
      opts.timeoutMs ?? READ_TIMEOUT_MS,
    );
  });
  try {
    const read = cdp.send(target, "Fetch.getResponseBody", { requestId });
    // Whichever loses the race must not surface as an unhandled rejection later.
    read.catch(() => undefined);
    const r = await Promise.race([read, timeout]);
    const base64 = r.base64Encoded ? r.body : bytesToBase64(utf8Encode(r.body));
    const size = base64ByteLength(base64);
    if (size > maxBytes) {
      return {
        body: { base64: "", unavailable: `too large to edit (${size} bytes)` },
        stuck: false,
      };
    }
    return { body: { base64 }, stuck: false };
  } catch (err) {
    const stuck = err instanceof CdpTimeoutError;
    const why = stuck ? "body read timed out" : `could not be read: ${errorMessage(err)}`;
    return { body: { base64: "", unavailable: why }, stuck };
  } finally {
    clearTimeout(timer);
  }
}

export function loadResponseBody(
  cdp: Pick<Cdp, "send">,
  item: PausedItem,
  opts: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<BodyRead> {
  return readFetchResponseBody(cdp, item.target, item.fetchRequestId, opts);
}
