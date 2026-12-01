import { bytesToBase64, utf8Encode } from "./bytes";
import { parseHeaderLines } from "./raw";
import type { HttpResponse, ParseResult } from "./types";

const STATUS_LINE = /^(HTTP\/\S+) ([1-9]\d{2})(?: (.*))?$/;

/** Parses an edited raw response. The body (everything after the first blank line) is kept verbatim. */
export function parseRawResponse(raw: string): ParseResult<HttpResponse> {
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split ? raw.slice(0, split.index) : raw.replace(/\r?\n$/, "");
  const bodyRaw = split ? raw.slice(split.index + split[0].length) : "";

  const [statusLine = "", ...headerLines] = head.split(/\r?\n/);
  const match = STATUS_LINE.exec(statusLine.trimEnd());
  if (!match) return { ok: false, error: `line 1: malformed status line "${statusLine}"` };
  const [, httpVersion = "HTTP/1.1", code = "", reason = ""] = match;

  const headers = parseHeaderLines(headerLines);
  if (!headers.ok) return headers;

  const response: HttpResponse = {
    status: Number(code),
    statusText: reason,
    httpVersion,
    headers: headers.value,
  };
  if (bodyRaw !== "") response.body = { base64: bytesToBase64(utf8Encode(bodyRaw)) };
  return { ok: true, value: response };
}
