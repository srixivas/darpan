import type { JwtDecoded } from "./types";

const MAX_JWT_LENGTH = 32_768;
const MAX_JSON_DEPTH = 32;
const MAX_DISPLAY_CLAIM_LEN = 128;
const MAX_EXP_SECONDS = 8.64e12;

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
  BASE64URL_LOOKUP[BASE64URL_ALPHABET.charCodeAt(i)] = i;
}

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function isBase64UrlChars(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    const code = segment.charCodeAt(i);
    if (code >= 128 || BASE64URL_LOOKUP[code] === -1) return false;
  }
  return true;
}

/** Pure base64url-to-bytes decoder without DOM/Node globals. */
function decodeBase64UrlBytes(segment: string): Uint8Array | null {
  const len = segment.length;
  if (len === 0 || len % 4 === 1) return null;

  const outLen = Math.floor((len * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < len; i += 4) {
    const c0 = BASE64URL_LOOKUP[segment.charCodeAt(i)] ?? -1;
    const c1 = BASE64URL_LOOKUP[segment.charCodeAt(i + 1)] ?? -1;
    if (c0 === -1 || c1 === -1) return null;

    const has2 = i + 2 < len;
    const has3 = i + 3 < len;
    const c2 = has2 ? (BASE64URL_LOOKUP[segment.charCodeAt(i + 2)] ?? -1) : 0;
    const c3 = has3 ? (BASE64URL_LOOKUP[segment.charCodeAt(i + 3)] ?? -1) : 0;
    if (c2 === -1 || c3 === -1) return null;

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outIdx++] = (triple >> 16) & 0xff;
    if (has2) out[outIdx++] = (triple >> 8) & 0xff;
    if (has3) out[outIdx++] = triple & 0xff;
  }

  return out;
}

function sanitizeJsonObject(
  root: Record<string, unknown>,
  maxDepth = MAX_JSON_DEPTH,
): Record<string, unknown> {
  const sanitizedRoot = Object.create(null) as Record<string, unknown>;
  const stack: Array<{ src: unknown; depth: number; assign: (val: unknown) => void }> = [];

  for (const key of Object.keys(root)) {
    if (key === "__proto__") continue;
    stack.push({
      src: root[key],
      depth: 1,
      assign: (val) => {
        sanitizedRoot[key] = val;
      },
    });
  }

  while (stack.length > 0) {
    const item = stack.pop();
    if (!item) continue;
    const { src, depth, assign } = item;

    if (src === null || typeof src !== "object") {
      assign(src);
      continue;
    }

    if (depth >= maxDepth) {
      assign(null);
      continue;
    }

    if (Array.isArray(src)) {
      const arr: unknown[] = new Array(src.length);
      assign(arr);
      for (let i = src.length - 1; i >= 0; i--) {
        const idx = i;
        stack.push({
          src: src[idx],
          depth: depth + 1,
          assign: (val) => {
            arr[idx] = val;
          },
        });
      }
      continue;
    }

    const obj = src as Record<string, unknown>;
    const copy = Object.create(null) as Record<string, unknown>;
    assign(copy);
    for (const key of Object.keys(obj)) {
      if (key === "__proto__") continue;
      stack.push({
        src: obj[key],
        depth: depth + 1,
        assign: (val) => {
          copy[key] = val;
        },
      });
    }
  }

  return sanitizedRoot;
}

function decodeBase64UrlJsonObject(segment: string): Record<string, unknown> | null {
  const bytes = decodeBase64UrlBytes(segment);
  if (!bytes) return null;
  let text: string;
  try {
    text = UTF8_DECODER.decode(bytes);
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return sanitizeJsonObject(parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

/** Linear-time check for 3 dot-separated base64url segments bounded to 32 KiB. */
export function isJwtShape(value: string): boolean {
  const s = value.trim();
  if (s.length === 0 || s.length > MAX_JWT_LENGTH) return false;

  const dot1 = s.indexOf(".");
  if (dot1 < 2) return false;
  const dot2 = s.indexOf(".", dot1 + 1);
  if (dot2 - dot1 - 1 < 2) return false;
  if (s.indexOf(".", dot2 + 1) !== -1) return false;

  const header = s.slice(0, dot1);
  const payload = s.slice(dot1 + 1, dot2);
  const sig = s.slice(dot2 + 1);
  if (sig.length % 4 === 1) return false;

  return isBase64UrlChars(header) && isBase64UrlChars(payload) && isBase64UrlChars(sig);
}

function sanitizeDisplayText(text: string, maxLen = MAX_DISPLAY_CLAIM_LEN): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) continue;
    out += text[i];
    if (out.length >= maxLen) {
      if (i + 1 < text.length) return `${out.slice(0, maxLen - 1)}…`;
      break;
    }
  }
  return out;
}

function formatRelativeDuration(absSeconds: number): string {
  if (absSeconds < 60) return `${absSeconds} sec`;
  if (absSeconds < 3600) return `${Math.round(absSeconds / 60)} min`;
  if (absSeconds < 86_400) return `${Math.round(absSeconds / 3600)} hr`;
  return `${Math.round(absSeconds / 86_400)} d`;
}

function formatExpiryClause(exp: number | undefined, nowMs: number): string | null {
  if (exp === undefined || !Number.isFinite(exp) || Math.abs(exp) > MAX_EXP_SECONDS) {
    return null;
  }
  const diffSec = Math.round(exp - nowMs / 1000);
  if (diffSec >= 0) {
    return `expires in ${formatRelativeDuration(diffSec)}`;
  }
  return `expired ${formatRelativeDuration(-diffSec)} ago`;
}

function formatExpTimestamp(exp: number): string {
  if (!Number.isFinite(exp) || Math.abs(exp) > MAX_EXP_SECONDS) return String(exp);
  const date = new Date(exp * 1000);
  if (Number.isNaN(date.getTime())) return String(exp);
  return date.toISOString();
}

/** Decodes a JWT header and payload without verifying the signature. */
export function decodeJwt(
  token: string,
  nowMs?: number,
): { decoded: JwtDecoded; summary: string; tooltip: string } | null {
  const s = token.trim();
  if (!isJwtShape(s)) return null;

  const dot1 = s.indexOf(".");
  const dot2 = s.indexOf(".", dot1 + 1);
  const header = decodeBase64UrlJsonObject(s.slice(0, dot1));
  if (!header) return null;
  const payload = decodeBase64UrlJsonObject(s.slice(dot1 + 1, dot2));
  if (!payload) return null;
  const sig = s.slice(dot2 + 1);

  const decoded: JwtDecoded = { header, payload };
  if (typeof header.alg === "string") decoded.alg = header.alg;
  if (typeof header.typ === "string") decoded.typ = header.typ;
  if (typeof payload.sub === "string") decoded.sub = payload.sub;
  if (typeof payload.iss === "string") decoded.iss = payload.iss;
  if (typeof payload.exp === "number" && Number.isFinite(payload.exp)) decoded.exp = payload.exp;
  if (typeof payload.iat === "number" && Number.isFinite(payload.iat)) decoded.iat = payload.iat;
  if (typeof payload.nbf === "number" && Number.isFinite(payload.nbf)) decoded.nbf = payload.nbf;

  const isUnsigned = sig.length === 0 || decoded.alg?.toLowerCase() === "none";
  const notice = isUnsigned ? "(unsigned) (unverified)" : "(unverified)";

  const displayAlg = decoded.alg ? sanitizeDisplayText(decoded.alg) : "";
  const algPart = displayAlg !== "" ? `JWT (${displayAlg})` : "JWT";
  const expClause = formatExpiryClause(decoded.exp, nowMs ?? Date.now());
  const tooltip = expClause ? `${algPart}, ${expClause} ${notice}` : `${algPart} ${notice}`;

  const summaryParts: string[] = [];
  if (displayAlg !== "") summaryParts.push(`alg=${displayAlg}`);
  if (decoded.sub) {
    const sub = sanitizeDisplayText(decoded.sub);
    if (sub !== "") summaryParts.push(`sub=${sub}`);
  }
  if (decoded.iss) {
    const iss = sanitizeDisplayText(decoded.iss);
    if (iss !== "") summaryParts.push(`iss=${iss}`);
  }
  if (decoded.exp !== undefined) summaryParts.push(`exp=${formatExpTimestamp(decoded.exp)}`);
  const summary =
    summaryParts.length > 0 ? `JWT: ${summaryParts.join(", ")} ${notice}` : `JWT ${notice}`;

  return { decoded, summary, tooltip };
}
