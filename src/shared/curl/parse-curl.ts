import { bytesToBase64, utf8Encode } from "../http/bytes";
import type { Header, HttpRequest, ParseResult } from "../http/types";
import { printfBytes, shellTokens, type Token } from "./shell-tokens";

const fail = (error: string): ParseResult<HttpRequest> => ({ ok: false, error });

// RFC 9110 token syntax for HTTP methods and header field names.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_CTL = /[\r\n\0]/;
// eslint-disable-next-line no-control-regex
const URL_CTL = /[\x00-\x1f\x7f]/;

const NOOP_FLAGS = new Set(["--compressed", "-k", "--insecure", "-L", "--location"]);

const OPTIONS = new Map<string, string>([
  ["-X", "request"],
  ["--request", "request"],
  ["-H", "header"],
  ["--header", "header"],
  ["--url", "url"],
  ["-d", "data"],
  ["--data", "data"],
  ["--data-ascii", "data"],
  ["--data-raw", "data-raw"],
  ["--data-binary", "binary"],
  ["--data-urlencode", "urlencode"],
  ["-b", "cookie"],
  ["--cookie", "cookie"],
  ["-A", "agent"],
  ["--user-agent", "agent"],
  ["-e", "referer"],
  ["--referer", "referer"],
  ["-u", "user"],
  ["--user", "user"],
]);

function joinBytes(chunks: Uint8Array[], sep: number): Uint8Array {
  if (chunks.length === 1) return chunks[0] ?? new Uint8Array(0);
  const total = chunks.reduce((sum, c) => sum + c.length, 0) + Math.max(0, chunks.length - 1);
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) out[offset++] = sep;
    const chunk = chunks[i] ?? new Uint8Array(0);
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function urlEncodeData(val: string): string {
  const eq = val.indexOf("=");
  if (eq === 0) return encodeURIComponent(val.slice(1));
  if (eq > 0) return `${val.slice(0, eq)}=${encodeURIComponent(val.slice(eq + 1))}`;
  return encodeURIComponent(val);
}

function validateUrl(url: string): string | null {
  if (!url || URL_CTL.test(url)) return "invalid URL";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "invalid URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "unsupported URL protocol";
  }
  return null;
}

function appendQuery(url: string, suffix: string): string {
  const hashAt = url.indexOf("#");
  let head = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : url.slice(hashAt);
  if (/^https?:\/\/[^/?#]+$/i.test(head)) head += "/";
  return `${head}${head.includes("?") ? (/[?&]$/.test(head) ? "" : "&") : "?"}${suffix}${hash}`;
}

export function parseCurl(command: string): ParseResult<HttpRequest> {
  const parsed = shellTokens(command);
  if (typeof parsed === "string") return fail(parsed);
  let args = parsed;
  let binaryInput: Uint8Array | undefined;
  if (
    args[0]?.text === "printf" &&
    args[1]?.text === "%b" &&
    args[3]?.text === "|" &&
    args[4]?.text === "curl"
  ) {
    binaryInput = printfBytes(args[2]?.text ?? "") ?? undefined;
    if (!binaryInput) return fail("unsupported printf escape");
    args = args.slice(4);
  }
  if (args[0]?.text !== "curl") return fail("expected curl command");

  let method: string | undefined;
  let url: string | undefined;
  let get = false;
  const headers: Header[] = [];
  const data: Token[] = [];
  let bodyBytes: Uint8Array | undefined;

  for (let i = 1; i < args.length; i++) {
    const token = args[i];
    if (!token) continue;
    const arg = token.text;
    if (NOOP_FLAGS.has(arg)) continue;
    if (arg === "-G" || arg === "--get") {
      get = true;
      continue;
    }
    if (arg.startsWith("-") && arg !== "-") {
      let flag = arg;
      let valToken: Token | undefined;
      if (arg.startsWith("--")) {
        const eq = arg.indexOf("=");
        if (eq > 0) {
          flag = arg.slice(0, eq);
          valToken = { text: arg.slice(eq + 1), bytes: token.bytes.subarray(eq + 1) };
        }
      } else if (arg.length > 2 && OPTIONS.has(arg.slice(0, 2))) {
        flag = arg.slice(0, 2);
        valToken = { text: arg.slice(2), bytes: token.bytes.subarray(2) };
      }
      const kind = OPTIONS.get(flag);
      if (!kind) return fail(`unsupported flag ${flag}`);
      if (!valToken) {
        valToken = args[++i];
        if (!valToken) return fail(`missing value for ${flag}`);
      }
      const val = valToken.text;
      if (kind === "request") {
        if (!TOKEN.test(val)) return fail("invalid method");
        method = val;
      } else if (kind === "url") {
        if (url !== undefined) return fail("multiple URLs are not supported");
        url = val;
      } else if (kind === "header") {
        const colon = val.indexOf(":");
        if (colon <= 0) return fail("malformed header");
        const name = val.slice(0, colon);
        const value = val.slice(colon + 1).trimStart();
        if (!TOKEN.test(name)) return fail("invalid header name");
        if (HEADER_CTL.test(value)) return fail("invalid header value");
        headers.push({ name, value });
      } else if (kind === "cookie" || kind === "agent" || kind === "referer") {
        if (HEADER_CTL.test(val)) return fail("invalid header value");
        const name = kind === "cookie" ? "Cookie" : kind === "agent" ? "User-Agent" : "Referer";
        headers.push({ name, value: val });
      } else if (kind === "user") {
        headers.push({ name: "Authorization", value: `Basic ${bytesToBase64(valToken.bytes)}` });
      } else if (kind === "binary") {
        if (bodyBytes !== undefined) return fail("multiple --data-binary flags are not supported");
        if (val === "@-") {
          if (!binaryInput) return fail("--data-binary @- requires supported printf input");
          bodyBytes = binaryInput;
        } else if (val.startsWith("@")) return fail("file data is not supported");
        else bodyBytes = valToken.bytes;
      } else if (kind === "urlencode") {
        const eq = val.indexOf("=");
        const at = val.indexOf("@");
        if (at >= 0 && (eq < 0 || at < eq)) return fail("file data is not supported");
        const encoded = urlEncodeData(val);
        data.push({ text: encoded, bytes: utf8Encode(encoded) });
      } else if (kind === "data") {
        if (val.startsWith("@")) return fail("file data is not supported");
        data.push(valToken);
      } else {
        data.push(valToken);
      }
      continue;
    }
    if (url === undefined) url = arg;
    else return fail(`unexpected argument ${arg}`);
  }

  if (url === undefined) return fail("missing URL");
  const urlErr = validateUrl(url);
  if (urlErr) return fail(urlErr);
  if (data.length && bodyBytes !== undefined) return fail("multiple body forms are not supported");
  if (get && bodyBytes !== undefined) return fail("-G cannot be used with --data-binary");

  if (get && data.length) {
    url = appendQuery(url, data.map((d) => d.text).join("&"));
  } else if (data.length) {
    bodyBytes = joinBytes(
      data.map((d) => d.bytes),
      0x26,
    );
  }

  return {
    ok: true,
    value: {
      method: method ?? (get ? "GET" : data.length || bodyBytes ? "POST" : "GET"),
      url,
      httpVersion: "HTTP/1.1",
      headers,
      ...(bodyBytes && bodyBytes.length ? { body: { base64: bytesToBase64(bodyBytes) } } : {}),
    },
  };
}
