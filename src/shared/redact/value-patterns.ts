import type { CredentialRules } from "../credentials";
import { isSecretKey } from "./key-match";
import { defaultMask, type Mask } from "./mask";

/**
 * Value-shape detection: secrets that no key name announces. Every pattern is linear (no nested
 * quantifiers; tested with regexRisk). Over-redacting is fine here, leaking is not.
 */
export const TOKEN_SOURCES = {
  jwt: "eyJ[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]*",
  scheme: "\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{8,}",
  prefix:
    "\\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|xox[bparso]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|npm_[A-Za-z0-9]{30,})",
  opaque: "[A-Za-z0-9_-]{24,}",
} as const;

const JWT = new RegExp(TOKEN_SOURCES.jwt, "g");
const SCHEME = new RegExp(TOKEN_SOURCES.scheme, "gi");
const PREFIX = new RegExp(TOKEN_SOURCES.prefix, "g");
const OPAQUE = new RegExp(TOKEN_SOURCES.opaque, "g");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PARAM = /([?&;#])([^=&;#?\s"'<>\\/]{1,100})=([^&;#\s"'<>\\]*)/g;
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>"'\\]+/gi;

const hasLetter = (s: string): boolean => /[A-Za-z]/.test(s);
const hasDigit = (s: string): boolean => /\d/.test(s);

/** Long run mixing letters and digits that is not a plain UUID. */
function isOpaque(s: string): boolean {
  return !UUID.test(s) && hasLetter(s) && hasDigit(s);
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}

/** JWTs, Bearer/Basic credentials, well-known token prefixes and long opaque tokens, anywhere. */
export function redactTokens(text: string, mask: Mask = defaultMask): string {
  return text
    .replace(JWT, (m) => mask(m))
    .replace(SCHEME, (m) => `${/^\S+/.exec(m)?.[0] ?? ""} ${mask(m.replace(/^\S+\s+/, ""))}`)
    .replace(PREFIX, (m) => mask(m))
    .replace(OPAQUE, (m) => (isOpaque(m) ? mask(m) : m));
}

/** A path segment that looks like a token rather than a name: reset links, invites, sessions. */
function isTokenSegment(seg: string): boolean {
  if (seg.length < 12 || UUID.test(seg) || !/^[A-Za-z0-9_-]+$/.test(seg)) return false;
  if (!hasLetter(seg) || !hasDigit(seg)) return false;
  return seg.length >= 16 || (/[a-z]/.test(seg) && /[A-Z]/.test(seg));
}

/** Masks token-looking path segments of one URL; the query and fragment are left to the caller. */
export function redactPathSegments(url: string, mask: Mask = defaultMask): string {
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(.*)$/is.exec(url);
  const rel = /^([^?#]*)(.*)$/s.exec(url);
  const [head, path, rest] = m ? [m[1], m[2], m[3]] : ["", rel?.[1] ?? url, rel?.[2] ?? ""];
  const masked = (path as string)
    .split("/")
    .map((seg) => (isTokenSegment(seg) ? mask(seg) : seg))
    .join("/");
  return `${head}${masked}${rest}`;
}

/** `?k=v`, `&k=v`, `;k=v` and `#k=v` pairs anywhere in text; the value goes when the key is a credential. */
export function redactParamPairs(
  text: string,
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): string {
  return text.replace(PARAM, (all, sep: string, key: string, value: string) =>
    value !== "" && isSecretKey(safeDecode(key), rules)
      ? `${sep}${key}=${mask(safeDecode(value))}`
      : all,
  );
}

/**
 * Everything value-shaped in free text or a header value: URL userinfo and token path segments,
 * credential parameters, then the token patterns.
 */
export function redactText(
  text: string,
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): string {
  const urls = text.replace(URL_IN_TEXT, (u) =>
    redactPathSegments(
      u.replace(
        /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i,
        (_m, s: string, info: string) => `${s}${mask(info)}@`,
      ),
      mask,
    ),
  );
  return redactTokens(redactParamPairs(urls, rules, mask), mask);
}
