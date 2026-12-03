import {
  classifyHeaderCredential,
  classifyParamCredential,
  DEFAULT_CREDENTIAL_RULES,
} from "../credentials";
import type { Header, HttpRequest } from "../http/types";
import { redactBody } from "./redact-body";

export const REDACTED = "<redacted>";

const ALWAYS_SECRET_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
]);

// The credential rules also match any header containing "key" or "auth" as a substring, which would
// hide harmless names like X-API-Keyboard. A copy should stay readable, so a header is redacted only
// when a whole dash/underscore-separated word of its name is a credential word.
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "key",
  "apikey",
  "token",
  "secret",
  "session",
  "sessionid",
  "auth",
  "jwt",
  "csrf",
  "xsrf",
  "credential",
  "credentials",
  "password",
]);

function isSecretHeader(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (classifyHeaderCredential(lower, DEFAULT_CREDENTIAL_RULES) === null) return false;
  if (ALWAYS_SECRET_HEADERS.has(lower)) return true;
  return lower.split(/[-_]/).some((word) => SECRET_WORDS.has(word));
}

/** `a=1; b=2` -> `a=<redacted>; b=<redacted>`: names stay, values go. */
function redactCookiePairs(value: string): string {
  return value
    .split(";")
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq === -1 ? pair : `${pair.slice(0, eq + 1)}${REDACTED}`;
    })
    .join(";");
}

/** Only the cookie pair is secret; attributes such as Path and Expires stay. */
function redactSetCookie(value: string): string {
  const semi = value.indexOf(";");
  const pair = semi === -1 ? value : value.slice(0, semi);
  const rest = semi === -1 ? "" : value.slice(semi);
  return `${redactCookiePairs(pair)}${rest}`;
}

function redactHeaderValue(lowerName: string, value: string): string {
  if (lowerName === "cookie") return redactCookiePairs(value);
  if (lowerName === "set-cookie") return redactSetCookie(value);
  if (lowerName === "authorization" || lowerName === "proxy-authorization") {
    // Keep the scheme (Bearer, Basic) so the copy still shows what kind of credential was sent.
    const m = /^(\S+)\s+\S/.exec(value);
    return m ? `${m[1]} ${REDACTED}` : REDACTED;
  }
  return REDACTED;
}

export function redactHeaders(headers: readonly Header[]): Header[] {
  return headers.map((h) => {
    if (!isSecretHeader(h.name)) return h;
    return { name: h.name, value: redactHeaderValue(h.name.trim().toLowerCase(), h.value) };
  });
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}

/** Replaces the value of token-like query parameters; the fragment and other params are untouched. */
export function redactUrl(url: string): string {
  const q = url.indexOf("?");
  if (q === -1) return url;
  const hash = url.indexOf("#", q);
  const end = hash === -1 ? url.length : hash;
  const query = url.slice(q + 1, end);
  const redacted = query
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq === -1) return pair;
      const name = safeDecode(pair.slice(0, eq)).toLowerCase();
      if (classifyParamCredential(name, DEFAULT_CREDENTIAL_RULES) === null) return pair;
      return `${pair.slice(0, eq + 1)}${REDACTED}`;
    })
    .join("&");
  return `${url.slice(0, q + 1)}${redacted}${url.slice(end)}`;
}

/** Returns a copy of the request with credential headers and query params replaced by `<redacted>`. */
export function redactSecrets(req: HttpRequest): HttpRequest {
  const { body } = redactBody(req.body, req.headers);
  const out: HttpRequest = { ...req, url: redactUrl(req.url), headers: redactHeaders(req.headers) };
  if (body) out.body = body;
  return out;
}

/** True when redaction could not look into the body (multipart, binary, too big or malformed). */
export function hasUnredactedBody(req: HttpRequest): boolean {
  return !redactBody(req.body, req.headers).complete;
}
