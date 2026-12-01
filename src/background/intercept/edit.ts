import type { Protocol } from "devtools-protocol";
import {
  base64ToBytes,
  bytesToBase64,
  getHeader,
  parseRawRequest,
  serializeRequest,
  utf8Encode,
  type Body,
  type Header,
  type HttpRequest,
} from "../../shared/http";
import type { PausedItem } from "./types";

export type ContinueParams = Protocol.Fetch.ContinueRequestRequest;

export type EditOutcome =
  | { ok: true; params: ContinueParams; edited: boolean; warnings: string[] }
  | { ok: false; error: string };

// Chrome rejects these in continueRequest and leaves the request paused (P1 Probe 3); it derives both.
const UNSAFE = new Set(["host", "content-length"]);

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const safeHeaders = (headers: Header[]): Header[] =>
  headers.filter((h) => !UNSAFE.has(h.name.toLowerCase()));

const sameHeaders = (a: Header[], b: Header[]): boolean =>
  a.length === b.length && a.every((h, i) => h.name === b[i]?.name && h.value === b[i]?.value);

/** The body as the editor showed it; binary or unavailable bodies appear as placeholders. */
function shownBody(req: HttpRequest): Uint8Array {
  const text = serializeRequest(req);
  return utf8Encode(text.slice(text.indexOf("\r\n\r\n") + 4));
}

/** Null when the edit left the body as shown, so placeholders never replace the real bytes. */
function changedBody(orig: HttpRequest, body: Body | undefined): Uint8Array | null {
  const next = base64ToBytes(body?.base64 ?? "");
  const original = orig.body?.unavailable ? null : base64ToBytes(orig.body?.base64 ?? "");
  if ((original && sameBytes(next, original)) || sameBytes(next, shownBody(orig))) return null;
  return next;
}

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Turns the edited raw text of a paused request into continueRequest params. */
export function buildContinue(item: PausedItem, raw: string): EditOutcome {
  const orig = item.request;
  const origUrl = new URL(orig.url);
  const parsed = parseRawRequest(raw, { scheme: origUrl.protocol === "http:" ? "http" : "https" });
  if (!parsed.ok) return parsed;
  const next = parsed.value;
  const nextUrl = parseUrl(next.url);
  if (!nextUrl) return { ok: false, error: `invalid request URL "${next.url}"` };

  const params: ContinueParams = { requestId: item.fetchRequestId };
  const warnings: string[] = [];

  if (nextUrl.href !== origUrl.href) params.url = nextUrl.href;
  if (nextUrl.host !== origUrl.host) warnings.push("Host changed: request URL rewritten");
  const host = getHeader(next.headers, "Host");
  if (host !== undefined && host !== nextUrl.host) {
    warnings.push("Host header ignored: Chrome derives it from the URL");
  }

  if (next.method !== orig.method) params.method = next.method;

  const headers = safeHeaders(next.headers);
  if (!sameHeaders(headers, safeHeaders(orig.headers))) params.headers = headers;

  const body = changedBody(orig, next.body);
  if (body) params.postData = bytesToBase64(body);
  else if (params.method && !orig.body) params.postData = "";

  const length = getHeader(next.headers, "Content-Length");
  const sent = body ?? (orig.body?.unavailable ? null : base64ToBytes(orig.body?.base64 ?? ""));
  if (length !== undefined && sent && length.trim() !== String(sent.length)) {
    warnings.push(`Content-Length removed: Chrome sets it from the body (${sent.length} bytes)`);
  }

  if (getHeader(next.headers, "Sec-Fetch-Site") !== getHeader(orig.headers, "Sec-Fetch-Site")) {
    warnings.push("Sec-Fetch-Site edits are ignored by Chrome");
  }

  const edited = Object.keys(params).length > 1;
  return {
    ok: true,
    params: edited ? params : { requestId: item.fetchRequestId },
    edited,
    warnings,
  };
}
