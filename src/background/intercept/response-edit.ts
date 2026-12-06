import type { Protocol } from "devtools-protocol";
import {
  base64ToBytes,
  bytesToBase64,
  getHeader,
  parseRawResponse,
  removeHeader,
  serializeResponse,
  setHeader,
  utf8Decode,
  utf8Encode,
  type Body,
  type Header,
} from "../../shared/http";
import { changedBody, sameHeaders, shownBody } from "./body-diff";
import { MAX_BODY_BYTES } from "./response";
import { is3xx, phraseFor } from "./status";
import type { PausedItem } from "./types";

export type ResponseSend =
  | { method: "Fetch.fulfillRequest"; params: Protocol.Fetch.FulfillRequestRequest }
  | { method: "Fetch.continueResponse"; params: Protocol.Fetch.ContinueResponseRequest };

export type ResponseOutcome =
  | { ok: true; send: ResponseSend | null; edited: boolean; warnings: string[] }
  | { ok: false; error: string };

const REDIRECT_ERROR =
  "Chrome follows the original redirect and ignores edits to a 3xx response (including Location); " +
  "change the status to a non-3xx code to replace it";
const BINARY_ERROR =
  "Binary bodies can't be edited as text: leave the [binary body] placeholder unchanged";
const COOKIE_IGNORED =
  "Set-Cookie edits are ignored: the body could not be loaded, so the response is continued, not replaced";
const EMPTY_BODY = "The original body could not be read; the response is sent with an empty body";

/** Bytes we can send for a body, or null when Chrome never gave them to us. */
function knownBytes(body: Body | undefined): Uint8Array | null {
  if (!body) return new Uint8Array();
  return body.unavailable !== undefined ? null : base64ToBytes(body.base64);
}

/**
 * Chrome never decodes a fulfilled body (P1 Probe 5) and ignores framing headers (P3b Q11): the
 * body goes out decoded with a matching Content-Length. Set-Cookie lines stay separate entries;
 * a joined value is rejected with -32602 (P3b Q4).
 */
export function fulfilHeaders(headers: Header[], length: number): Header[] {
  const stripped = removeHeader(removeHeader(headers, "Content-Encoding"), "Transfer-Encoding");
  return setHeader(stripped, "Content-Length", String(length));
}

/** The fulfil that releases a response whose body was read as a stream: decoded bytes, matching framing headers. */
export function fulfilDecoded(
  requestId: string,
  head: { status: number; statusText: string; headers: Header[] },
  bytes: Uint8Array,
): Protocol.Fetch.FulfillRequestRequest {
  return {
    requestId,
    responseCode: head.status,
    ...phraseFor(head.status, head.statusText),
    responseHeaders: fulfilHeaders(head.headers, bytes.length),
    body: bytesToBase64(bytes),
  };
}

/** Releases a pause whose body stream was taken: the decoded body as it was, status and headers as shown. */
export function fulfilTaken(item: PausedItem): Protocol.Fetch.FulfillRequestRequest | null {
  return item.response && item.taken
    ? fulfilDecoded(item.fetchRequestId, item.response, item.taken)
    : null;
}

/**
 * Turns the edited raw text of a paused response into the call that releases it:
 * - null for an unchanged response (plain release);
 * - fulfillRequest when the body is known, the status becomes 3xx (only a fulfil with a body is
 *   followed, P3b Q10) or the pause must be terminated;
 * - otherwise continueResponse with both status and headers (never only one, P1 Probe 5).
 */
export function buildResponseRelease(
  item: PausedItem,
  raw: string,
  opts: { terminate?: boolean } = {},
): ResponseOutcome {
  const orig = item.response;
  if (!orig) return { ok: false, error: "not a response" };
  const parsed = parseRawResponse(raw, { maxBodyBytes: MAX_BODY_BYTES });
  if (!parsed.ok) return parsed;
  const next = parsed.value;

  const shown = utf8Encode(shownBody(serializeResponse(orig)));
  const body = changedBody(orig.body, shown, next.body);
  const edited =
    next.status !== orig.status ||
    next.statusText !== orig.statusText ||
    !sameHeaders(next.headers, orig.headers) ||
    body !== null;
  if (!edited) return { ok: true, send: null, edited: false, warnings: [] };
  if (item.redirect && is3xx(next.status)) return { ok: false, error: REDIRECT_ERROR };

  // A taken stream keeps its bytes even when the body is too large to show or edit.
  const original = knownBytes(orig.body) ?? item.taken ?? null;
  if (body && body.length > 0 && original && original.length > 0 && utf8Decode(original) === null) {
    return { ok: false, error: BINARY_ERROR };
  }

  const head = {
    requestId: item.fetchRequestId,
    responseCode: next.status,
    ...phraseFor(next.status, next.statusText),
  };
  const warnings: string[] = [];
  let bytes = body ?? original;
  if (!bytes && (is3xx(next.status) || opts.terminate)) {
    if (opts.terminate) warnings.push(EMPTY_BODY);
    bytes = new Uint8Array();
  }
  if (!bytes) {
    // The original body streams through untouched, so its encoding headers stay as they are.
    if (getHeader(next.headers, "Set-Cookie") !== undefined) warnings.push(COOKIE_IGNORED);
    const params = { ...head, responseHeaders: next.headers };
    return { ok: true, send: { method: "Fetch.continueResponse", params }, edited, warnings };
  }
  const params = {
    ...head,
    responseHeaders: fulfilHeaders(next.headers, bytes.length),
    body: bytesToBase64(bytes),
  };
  return { ok: true, send: { method: "Fetch.fulfillRequest", params }, edited, warnings };
}
