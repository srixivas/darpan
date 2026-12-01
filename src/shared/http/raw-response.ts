import { bytesToBase64, utf8Encode } from "./bytes";
import { parseHeaderLines } from "./raw";
import type { HttpResponse, ParseResult } from "./types";

const STATUS_LINE = /^(HTTP\/\S+) ([1-9]\d{2})(?: (.*))?$/;
// Visible ASCII and space only: the subset of RFC 9112 reason-phrase Chrome was seen to accept.
const REASON = /^[\x20-\x7e]*$/;
const DEFAULT_MAX_BODY = 10 * 1024 * 1024;

/** Parses an edited raw response. The body (everything after the first blank line) is kept verbatim. */
export function parseRawResponse(
  raw: string,
  opts: { maxBodyBytes?: number } = {},
): ParseResult<HttpResponse> {
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split ? raw.slice(0, split.index) : raw.replace(/\r?\n$/, "");
  const bodyRaw = split ? raw.slice(split.index + split[0].length) : "";

  const [statusLine = "", ...headerLines] = head.split(/\r?\n/);
  const match = STATUS_LINE.exec(statusLine.trimEnd());
  if (!match) return { ok: false, error: `line 1: malformed status line "${statusLine}"` };
  const [, httpVersion = "HTTP/1.1", code = "", reason = ""] = match;
  const status = Number(code);
  if (status > 599) return { ok: false, error: "line 1: status must be 100-599" };
  if (!REASON.test(reason)) {
    return { ok: false, error: "line 1: the reason phrase may only contain visible ASCII" };
  }

  const headers = parseHeaderLines(headerLines);
  if (!headers.ok) return headers;

  const response: HttpResponse = {
    status,
    statusText: reason,
    httpVersion,
    headers: headers.value,
  };
  if (bodyRaw !== "") {
    const bytes = utf8Encode(bodyRaw);
    const max = opts.maxBodyBytes ?? DEFAULT_MAX_BODY;
    if (bytes.length > max) {
      return { ok: false, error: `body too large (${bytes.length} bytes, limit ${max})` };
    }
    response.body = { base64: bytesToBase64(bytes) };
  }
  return { ok: true, value: response };
}
