import type { Protocol } from "devtools-protocol";
import type { Cdp, CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { bytesToBase64, utf8Encode, type Body, type HttpResponse } from "../../shared/http";
import { pausedId, toPausedItem } from "./paused";
import type { PausedItem } from "./types";

const DEFAULT_MAX_BODY = 10 * 1024 * 1024;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export const LOADING = "loading";
export const SET_COOKIE_NOTE =
  "Set-Cookie is hidden from the response stage by Chrome; a replaced response does not carry it.";
export const REDIRECT_NOTE =
  "Chrome follows the original redirect: edits apply only when the status is changed to a non-3xx code.";

export const isRedirectStatus = (status: number): boolean => REDIRECTS.has(status);

/** The response stage reuses the Fetch requestId of its request (P1 Probe 7), so the id is suffixed. */
export const responseId = (sessionId: string | undefined, fetchRequestId: string): string =>
  `${pausedId(sessionId, fetchRequestId)}:response`;

/** Response-stage pause → queue item; the body is loaded separately (see loadResponseBody). */
export function toResponseItem(
  target: CdpTarget,
  p: Protocol.Fetch.RequestPausedEvent,
  pausedAt: number,
): PausedItem {
  const status = p.responseStatusCode ?? 0;
  const response: HttpResponse = {
    status,
    statusText: p.responseStatusText ?? "",
    httpVersion: "HTTP/1.1",
    headers: (p.responseHeaders ?? []).map((h) => ({ name: h.name, value: h.value })),
  };
  const redirect = isRedirectStatus(status);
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
  return item;
}

/** The decoded body (Chrome removes Content-Encoding, P1 Probe 5), or why it is unavailable. */
export async function loadResponseBody(
  cdp: Pick<Cdp, "send">,
  item: PausedItem,
  maxBytes = DEFAULT_MAX_BODY,
): Promise<Body> {
  try {
    const r = await cdp.send(item.target, "Fetch.getResponseBody", {
      requestId: item.fetchRequestId,
    });
    const base64 = r.base64Encoded ? r.body : bytesToBase64(utf8Encode(r.body));
    const size = Math.floor((base64.length * 3) / 4) - (base64.match(/=+$/)?.[0].length ?? 0);
    if (size > maxBytes) return { base64: "", unavailable: `too large to edit (${size} bytes)` };
    return { base64 };
  } catch (err) {
    return { base64: "", unavailable: `could not be read: ${errorMessage(err)}` };
  }
}
