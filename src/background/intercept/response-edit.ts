import type { Protocol } from "devtools-protocol";
import {
  base64ToBytes,
  bytesToBase64,
  parseRawResponse,
  removeHeader,
  serializeResponse,
  setHeader,
  utf8Decode,
  utf8Encode,
  type Body,
} from "../../shared/http";
import { changedBody, sameHeaders, shownBody } from "./body-diff";
import { isRedirectStatus } from "./response";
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

/** Bytes we can send for a body, or null when Chrome never gave them to us. */
function knownBytes(body: Body | undefined): Uint8Array | null {
  if (!body) return new Uint8Array();
  return body.unavailable !== undefined ? null : base64ToBytes(body.base64);
}

/**
 * Turns the edited raw text of a paused response into the call that releases it: null for an
 * unchanged response (plain continue), fulfillRequest when the body is known, or continueResponse
 * with both status and headers (never only one, P1 Probe 5) when only the original body exists.
 */
export function buildResponseRelease(item: PausedItem, raw: string): ResponseOutcome {
  const orig = item.response;
  if (!orig) return { ok: false, error: "not a response" };
  const parsed = parseRawResponse(raw);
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
  if (item.redirect && isRedirectStatus(next.status)) return { ok: false, error: REDIRECT_ERROR };

  const original = knownBytes(orig.body);
  if (body && original && original.length > 0 && utf8Decode(original) === null) {
    return { ok: false, error: BINARY_ERROR };
  }

  const requestId = item.fetchRequestId;
  const head = {
    requestId,
    responseCode: next.status,
    ...(next.statusText !== "" && { responsePhrase: next.statusText }),
  };
  const bytes = body ?? original;
  if (!bytes) {
    // The original body streams through untouched, so its encoding headers stay as they are.
    const params = { ...head, responseHeaders: next.headers };
    return { ok: true, send: { method: "Fetch.continueResponse", params }, edited, warnings: [] };
  }
  // Chrome never decodes a fulfilled body (P1 Probe 5): send it decoded and say so in the headers.
  const headers = setHeader(
    removeHeader(next.headers, "Content-Encoding"),
    "Content-Length",
    String(bytes.length),
  );
  const params = { ...head, responseHeaders: headers, body: bytesToBase64(bytes) };
  return { ok: true, send: { method: "Fetch.fulfillRequest", params }, edited, warnings: [] };
}
