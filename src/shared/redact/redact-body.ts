import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import type { Body, Header } from "../http/types";

export const BODY_PLACEHOLDER = "<redacted>";

const MAX_BODY_BYTES = 1_000_000;
const MAX_DEPTH = 20;

// Whole key names only: a value merely resembling a secret, or a key like "pwd2", stays visible.
const SECRET_KEYS: ReadonlySet<string> = new Set([
  "password",
  "passwd",
  "pwd",
  "secret",
  "client_secret",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "api_key",
  "apikey",
  "session",
  "otp",
]);

export type RedactedBody = {
  body: Body | undefined;
  /** False when the body could carry secrets this module could not look into. */
  complete: boolean;
};

function contentType(headers: readonly Header[]): string {
  const h = headers.find((x) => x.name.toLowerCase() === "content-type");
  return (h?.value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}

function redactForm(source: string): string {
  return source
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      const name = safeDecode(eq === -1 ? pair : pair.slice(0, eq)).toLowerCase();
      if (!SECRET_KEYS.has(name)) return pair;
      return eq === -1 ? pair : `${pair.slice(0, eq + 1)}${BODY_PLACEHOLDER}`;
    })
    .join("&");
}

/** Returns null when the structure is deeper than the cap. */
function redactJson(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      const r = redactJson(item, depth + 1);
      if (r === null && item !== null && typeof item === "object") return null;
      out.push(r);
    }
    return out;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.has(k.toLowerCase())) {
        out[k] = BODY_PLACEHOLDER;
        continue;
      }
      const r = redactJson(v, depth + 1);
      if (r === null && v !== null && typeof v === "object") return null;
      out[k] = r;
    }
    return out;
  }
  return value;
}

const withText = (body: Body, s: string): Body => ({
  ...body,
  base64: bytesToBase64(utf8Encode(s)),
});

/**
 * Redacts known credential fields in form and JSON bodies. Multipart, binary, oversized, too deep
 * or unparseable bodies come back unchanged with `complete: false` so the caller can say so.
 */
export function redactBody(body: Body | undefined, headers: readonly Header[]): RedactedBody {
  if (!body || body.unavailable !== undefined || body.base64 === "") {
    return { body, complete: true };
  }
  const type = contentType(headers);
  const bytes = base64ToBytes(body.base64);
  const source = bytes.includes(0) ? null : utf8Decode(bytes);
  if (source === null || type.startsWith("multipart/")) return { body, complete: false };
  if (bytes.length > MAX_BODY_BYTES) return { body, complete: false };

  if (type === "application/x-www-form-urlencoded") {
    return { body: withText(body, redactForm(source)), complete: true };
  }
  const jsonLike = type === "application/json" || type.endsWith("+json");
  const sniffed = type === "" && /^\s*[{[]/.test(source);
  if (!jsonLike && !sniffed) return { body, complete: true };
  try {
    const out = redactJson(JSON.parse(source), 0);
    if (out === null && source.trim() !== "null") return { body, complete: false };
    return { body: withText(body, JSON.stringify(out)), complete: true };
  } catch {
    return { body, complete: false };
  }
}
