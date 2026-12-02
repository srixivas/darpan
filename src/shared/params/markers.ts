import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { ParamBadge, ParamValueType } from "./types";

const MAX_JWT_HEADER_LEN = 16_384;
const DECIMAL_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function isHexCode(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function isBase64UrlCode(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2d ||
    code === 0x5f
  );
}

function isBase64UrlSegment(segment: string): boolean {
  if (segment.length === 0) return false;
  for (let i = 0; i < segment.length; i++) {
    if (!isBase64UrlCode(segment.charCodeAt(i))) return false;
  }
  return true;
}

function decodeBase64UrlBytes(segment: string): Uint8Array | null {
  const std = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
  try {
    return base64ToBytes(padded);
  } catch {
    return null;
  }
}

/** Linear-time check for percent-encoded sequences inside an already-decoded value. */
export function hasDoubleEncoded(value: string): boolean {
  for (let i = 0; i + 2 < value.length; i++) {
    if (
      value.charCodeAt(i) === 0x25 &&
      isHexCode(value.charCodeAt(i + 1)) &&
      isHexCode(value.charCodeAt(i + 2))
    ) {
      return true;
    }
  }
  return false;
}

/** Linear-time JWT check: 3 non-empty base64url segments starting with an `eyJ` JSON object header. */
export function isJwt(value: string): boolean {
  const s = value.trim();
  const dot1 = s.indexOf(".");
  if (dot1 < 3) return false;
  const dot2 = s.indexOf(".", dot1 + 1);
  if (dot2 <= dot1 + 1 || dot2 >= s.length - 1) return false;
  if (s.indexOf(".", dot2 + 1) !== -1) return false;

  const header = s.slice(0, dot1);
  if (!header.startsWith("eyJ") || header.length > MAX_JWT_HEADER_LEN) return false;
  const payload = s.slice(dot1 + 1, dot2);
  const sig = s.slice(dot2 + 1);

  if (!isBase64UrlSegment(header) || !isBase64UrlSegment(payload) || !isBase64UrlSegment(sig)) {
    return false;
  }

  const bytes = decodeBase64UrlBytes(header);
  if (!bytes) return false;
  const jsonText = utf8Decode(bytes);
  if (jsonText === null) return false;
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

function isPrintableUtf8(bytes: Uint8Array): boolean {
  const text = utf8Decode(bytes);
  if (text === null || text.length === 0) return false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === undefined) return false;
    if (b === 0 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) || b === 0x7f) {
      return false;
    }
  }
  return true;
}

/** Non-ReDoS heuristic detecting Base64 / Base64URL payloads while rejecting ordinary words/IDs. */
export function isLikelyBase64(value: string): boolean {
  const s = value.trim();
  if (s.length < 8 || s.startsWith("/")) return false;

  let padStart = -1;
  let hasStd = false;
  let hasUrl = false;
  let hasNonDigit = false;

  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x3d) {
      if (padStart === -1) padStart = i;
      continue;
    }
    if (padStart !== -1) return false;
    if (c >= 0x30 && c <= 0x39) continue;
    hasNonDigit = true;
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) continue;
    if (c === 0x2b || c === 0x2f) {
      hasStd = true;
      continue;
    }
    if (c === 0x2d || c === 0x5f) {
      hasUrl = true;
      continue;
    }
    return false;
  }

  if (!hasNonDigit || (hasStd && hasUrl)) return false;
  const padCount = padStart === -1 ? 0 : s.length - padStart;
  if (padCount > 2) return false;
  if (padCount > 0 && s.length % 4 !== 0) return false;
  if (padCount === 0 && s.length % 4 === 1) return false;

  const bytes = decodeBase64UrlBytes(s);
  if (!bytes || bytes.length === 0) return false;
  if (isPrintableUtf8(bytes)) return true;
  return padCount > 0;
}

/** Detects security-relevant encoding markers on a decoded parameter value in linear time. */
export function detectBadges(value: string): ParamBadge[] {
  const badges: ParamBadge[] = [];
  if (hasDoubleEncoded(value)) badges.push("double-encoded");
  if (isJwt(value)) badges.push("jwt");
  else if (isLikelyBase64(value)) badges.push("base64");
  return badges;
}

/** Infers primitive parameter type for text-transported parameters (query, form, multipart). */
export function inferValueType(value: string): ParamValueType {
  if (value === "true" || value === "false") return "boolean";
  if (value === "null") return "null";
  if (DECIMAL_NUMBER.test(value)) return "number";
  return "string";
}
