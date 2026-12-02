import { base64ToBytes, utf8Decode, utf8Encode, bytesToBase64 } from "./bytes";
import type { Body, Header, HttpRequest, HttpResponse, ParseResult } from "./types";

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function getHeader(headers: Header[], name: string): string | undefined {
  return headers.find((h) => same(h.name, name))?.value;
}

/** Every value of a repeatable header, preserving wire order. */
export function getHeaders(headers: readonly Header[], name: string): string[] {
  return headers.filter((h) => same(h.name, name)).map((h) => h.value);
}

export function setHeader(headers: Header[], name: string, value: string): Header[] {
  const out: Header[] = [];
  let replaced = false;
  for (const h of headers) {
    if (!same(h.name, name)) out.push(h);
    else if (!replaced) {
      out.push({ name: h.name, value });
      replaced = true;
    }
  }
  if (!replaced) out.push({ name, value });
  return out;
}

export function removeHeader(headers: Header[], name: string): Header[] {
  return headers.filter((h) => !same(h.name, name));
}

function bodyText(body: Body | undefined): string {
  if (!body) return "";
  if (body.unavailable !== undefined) return `[body unavailable: ${body.unavailable}]`;
  const bytes = base64ToBytes(body.base64);
  const decoded = utf8Decode(bytes);
  const text = decoded ?? `[binary body: ${bytes.length} bytes — view as hex]`;
  return body.truncated ? `${text}\r\n[body truncated]` : text;
}

function serializeMessage(startLine: string, headers: Header[], body: Body | undefined): string {
  const lines = [startLine, ...headers.map((h) => `${h.name}: ${h.value}`)];
  return `${lines.join("\r\n")}\r\n\r\n${bodyText(body)}`;
}

export function serializeRequest(req: HttpRequest): string {
  const url = new URL(req.url);
  const headers =
    getHeader(req.headers, "Host") === undefined
      ? [{ name: "Host", value: url.host }, ...req.headers]
      : req.headers;
  return serializeMessage(
    `${req.method} ${url.pathname}${url.search} ${req.httpVersion}`,
    headers,
    req.body,
  );
}

export function serializeResponse(res: HttpResponse): string {
  return serializeMessage(
    `${res.httpVersion} ${res.status} ${res.statusText}`,
    res.headers,
    res.body,
  );
}

const REQUEST_LINE = /^(\S+) (\S+)(?: (HTTP\/\S+))?$/;
const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const ABSOLUTE_FORM = /^https?:\/\//i;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/** Header lines of a raw message; the start line is line 1 in error messages. */
export function parseHeaderLines(lines: string[]): ParseResult<Header[]> {
  const headers: Header[] = [];
  for (const [i, line] of lines.entries()) {
    const lineNo = i + 2; // the start line is line 1
    if (line.startsWith(" ") || line.startsWith("\t")) {
      return fail(`line ${lineNo}: obsolete line folding is not supported`);
    }
    const colon = line.indexOf(":");
    if (colon <= 0) return fail(`line ${lineNo}: malformed header "${line}"`);
    const name = line.slice(0, colon);
    if (!HEADER_TOKEN.test(name)) return fail(`line ${lineNo}: invalid header name "${name}"`);
    headers.push({ name, value: line.slice(colon + 1).trim() });
  }
  return { ok: true, value: headers };
}

export function parseRawRequest(
  raw: string,
  opts: { scheme: "http" | "https" },
): ParseResult<HttpRequest> {
  // Only the header section is normalised; everything after the first blank line is kept verbatim.
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split ? raw.slice(0, split.index) : raw;
  const bodyRaw = split ? raw.slice(split.index + split[0].length) : "";

  const [requestLine = "", ...headerLines] = head.split(/\r?\n/);
  const match = REQUEST_LINE.exec(requestLine.trimEnd());
  if (!match) return fail(`line 1: malformed request line "${requestLine}"`);
  const [, method = "", target = "", version] = match;

  const parsed = parseHeaderLines(headerLines);
  if (!parsed.ok) return parsed;
  const headers = parsed.value;

  let url: string;
  if (ABSOLUTE_FORM.test(target)) {
    url = target;
  } else if (target.startsWith("/")) {
    const host = getHeader(headers, "Host");
    if (!host) return fail("a Host header is required for an origin-form request target");
    url = `${opts.scheme}://${host}${target}`;
  } else {
    return fail(`line 1: unsupported request target "${target}"`);
  }

  const request: HttpRequest = { method, url, httpVersion: version ?? "HTTP/1.1", headers };
  if (bodyRaw !== "") request.body = { base64: bytesToBase64(utf8Encode(bodyRaw)) };
  return { ok: true, value: request };
}

export function withContentLength(req: HttpRequest): HttpRequest {
  if (!req.body && /^(GET|HEAD)$/i.test(req.method)) {
    return { ...req, headers: removeHeader(req.headers, "Content-Length") };
  }
  const length = req.body ? base64ToBytes(req.body.base64).length : 0;
  return { ...req, headers: setHeader(req.headers, "Content-Length", String(length)) };
}
