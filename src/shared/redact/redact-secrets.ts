import type { CredentialRules } from "../credentials";
import type { Header, HttpRequest, HttpResponse } from "../http/types";
import { isSecretKey } from "./key-match";
import { defaultMask, type Mask } from "./mask";
import { redactBody } from "./redact-body";
import { redactPathSegments, redactText, redactTokens } from "./value-patterns";

export const REDACTED = "<redacted>";

// Only these schemes are kept in an Authorization value; anything else could itself be the secret.
const AUTH_SCHEMES: ReadonlySet<string> = new Set([
  "bearer",
  "basic",
  "digest",
  "negotiate",
  "ntlm",
  "token",
  "hoba",
  "mutual",
  "aws4-hmac-sha256",
]);

/** `a=1; b=2` -> `a=<redacted>; b=<redacted>`: names stay, values go; nameless pairs go entirely. */
function redactCookiePairs(value: string, mask: Mask): string {
  return value
    .split(";")
    .map((pair) => {
      if (pair.trim() === "") return pair;
      const eq = pair.indexOf("=");
      if (eq === -1) return pair.replace(/\S.*$/, (m) => mask(m));
      return `${pair.slice(0, eq + 1)}${mask(pair.slice(eq + 1))}`;
    })
    .join(";");
}

/** Only the cookie pair is secret; attributes such as Path and Expires stay. */
function redactSetCookie(value: string, mask: Mask): string {
  const semi = value.indexOf(";");
  const pair = semi === -1 ? value : value.slice(0, semi);
  const rest = semi === -1 ? "" : value.slice(semi);
  return `${redactCookiePairs(pair, mask)}${rest}`;
}

function redactAuthorization(value: string, mask: Mask): string {
  const m = /^\s*(\S+)\s+(\S.*)$/.exec(value);
  const scheme = m?.[1];
  return scheme && AUTH_SCHEMES.has(scheme.toLowerCase())
    ? `${scheme} ${mask(m[2] as string)}`
    : mask(value);
}

function redactHeaderValue(lowerName: string, value: string, mask: Mask): string {
  if (lowerName === "cookie") return redactCookiePairs(value, mask);
  if (lowerName === "set-cookie") return redactSetCookie(value, mask);
  if (lowerName === "authorization" || lowerName === "proxy-authorization") {
    return redactAuthorization(value, mask);
  }
  return mask(value);
}

export function redactHeaders(
  headers: readonly Header[],
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): Header[] {
  return headers.map((h) => {
    // Not a credential header, but the value may still hold a URL, token or JWT (Location, Referer).
    if (!isSecretKey(h.name, rules, "header")) {
      return { name: h.name, value: redactText(h.value, rules, mask) };
    }
    return { name: h.name, value: redactHeaderValue(h.name.trim().toLowerCase(), h.value, mask) };
  });
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}

/** Redacts the value of credential-named `k=v` pairs separated by `&`. */
function redactPairs(part: string, rules: CredentialRules | undefined, mask: Mask): string {
  return part
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq === -1) return pair;
      if (!isSecretKey(safeDecode(pair.slice(0, eq)), rules)) return pair;
      return `${pair.slice(0, eq + 1)}${mask(safeDecode(pair.slice(eq + 1)))}`;
    })
    .join("&");
}

/** Hides URL userinfo, and credential values in the query and in a `k=v` fragment. */
export function redactUrl(url: string, rules?: CredentialRules, mask: Mask = defaultMask): string {
  let out = url.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i,
    (_m, scheme: string, userinfo: string) => `${scheme}${mask(userinfo)}@`,
  );
  const hash = out.indexOf("#");
  let fragment = "";
  if (hash !== -1) {
    const raw = out.slice(hash + 1);
    fragment = `#${raw.includes("=") ? redactPairs(raw, rules, mask) : raw}`;
    out = out.slice(0, hash);
  }
  const q = out.indexOf("?");
  if (q !== -1) out = `${out.slice(0, q + 1)}${redactPairs(out.slice(q + 1), rules, mask)}`;
  const q2 = out.indexOf("?");
  const path = redactPathSegments(q2 === -1 ? out : out.slice(0, q2), mask);
  return redactTokens(path + (q2 === -1 ? "" : out.slice(q2)) + fragment, mask);
}

export type RedactedRequest = {
  request: HttpRequest;
  /** The body could not be checked and was replaced by a placeholder. */
  bodyOmitted: boolean;
};

/** Credential headers, URL parts and body fields become `<redacted>`; unknown bodies are omitted. */
export function redactRequest(
  req: HttpRequest,
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): RedactedRequest {
  const { body, omitted } = redactBody(req.body, req.headers, rules, mask);
  const request: HttpRequest = {
    ...req,
    url: redactUrl(req.url, rules, mask),
    headers: redactHeaders(req.headers, rules, mask),
  };
  if (body) request.body = body;
  return { request, bodyOmitted: omitted };
}

export function redactSecrets(req: HttpRequest, rules?: CredentialRules): HttpRequest {
  return redactRequest(req, rules).request;
}

export type RedactedResponse = {
  response: HttpResponse;
  /** The body could not be checked and was replaced by a placeholder. */
  bodyOmitted: boolean;
};

/** Same fail-closed rules as a request: credential headers (Set-Cookie too) and body fields. */
export function redactResponse(
  res: HttpResponse,
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): RedactedResponse {
  const { body, omitted } = redactBody(res.body, res.headers, rules, mask);
  const response: HttpResponse = { ...res, headers: redactHeaders(res.headers, rules, mask) };
  if (body) response.body = body;
  else delete response.body;
  return { response, bodyOmitted: omitted };
}
