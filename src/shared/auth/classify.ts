import type { AuthInput, AuthResult, AuthSignal } from "./types";

const CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  "x-api-key",
  "x-auth-token",
  "x-access-token",
  "x-session-token",
  "x-csrf-token",
  "x-amz-security-token",
]);
const CREDENTIAL_PARAMS: ReadonlySet<string> = new Set([
  "access_token",
  "api_key",
  "apikey",
  "token",
  "auth",
  "session",
  "sid",
  "jwt",
]);
/** Only well-known scheme names are reported, so a raw token sent without a scheme is never echoed. */
const SCHEMES = new Map(
  [
    "Basic",
    "Bearer",
    "Digest",
    "Negotiate",
    "NTLM",
    "OAuth",
    "Token",
    "Hawk",
    "Mutual",
    "AWS4-HMAC-SHA256",
    "Splunk",
  ].map((s) => [s.toLowerCase(), s]),
);
/** Bounds the work for absurdly long cookies and query strings. */
const MAX_SCAN = 65536;

export const OTHER_SCHEME = "other";

function schemeOf(value: string): string {
  const word = /^\s*([^\s]+)/.exec(value.slice(0, 64))?.[1] ?? "";
  return SCHEMES.get(word.toLowerCase()) ?? OTHER_SCHEME;
}

function cookieCount(value: string): number {
  let n = 0;
  for (const part of value.slice(0, MAX_SCAN).split(";")) if (part.trim() !== "") n++;
  return n;
}

function queryNames(url: string): string[] {
  const hash = url.indexOf("#");
  const bare = hash < 0 ? url : url.slice(0, hash);
  const q = bare.indexOf("?");
  if (q < 0) return [];
  const names: string[] = [];
  for (const pair of bare.slice(q + 1, q + 1 + MAX_SCAN).split("&")) {
    const eq = pair.indexOf("=");
    if (eq < 0 || eq === pair.length - 1) continue; // no value: nothing is being sent
    const raw = pair.slice(0, eq).replace(/\+/g, " ");
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      // keep the raw spelling
    }
    names.push(name.toLowerCase());
  }
  return names;
}

/**
 * Classifies a request as authn when it carries a credential: an Authorization header, cookies, a
 * well-known token header or a well-known token query parameter. Any Cookie counts (which cookies
 * are session cookies is not known here). Empty values do not count; duplicates report once.
 */
export function classifyAuth(request: AuthInput): AuthResult {
  const signals: AuthSignal[] = [];
  const seen = new Set<string>();
  let cookies = 0;
  const add = (key: string, s: AuthSignal): void => {
    if (seen.has(key)) return;
    seen.add(key);
    signals.push(s);
  };
  for (const h of request.headers) {
    const name = h.name.trim().toLowerCase();
    if (h.value.trim() === "") continue;
    if (name === "authorization" || name === "proxy-authorization") {
      const scheme = schemeOf(h.value);
      add(`${name}:${scheme}`, { kind: name, scheme });
    } else if (name === "cookie") {
      cookies += cookieCount(h.value);
    } else if (CREDENTIAL_HEADERS.has(name)) {
      add(`h:${name}`, { kind: "header", name });
    }
  }
  if (cookies > 0) signals.push({ kind: "cookie", count: cookies });
  for (const name of queryNames(request.url)) {
    if (CREDENTIAL_PARAMS.has(name)) add(`q:${name}`, { kind: "query", name });
  }
  return { state: signals.length > 0 ? "authn" : "unauthn", signals };
}
