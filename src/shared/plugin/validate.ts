import type { Header, ParseResult } from "../http/types";
import type { PauseTransformResult } from "./types";

export const MAX_PLUGIN_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PLUGIN_BODY_BASE64_CHARS = Math.ceil(MAX_PLUGIN_BODY_BYTES / 3) * 4;
const MAX_URL_CHARS = 65_536;
const MAX_METHOD_CHARS = 64;
const MAX_HEADERS = 500;
const MAX_HEADER_NAME_CHARS = 256;
const MAX_HEADER_VALUE_CHARS = 32_768;

const ALLOWED_KEYS = new Set(["method", "url", "headers", "bodyBase64"]);
// RFC 9110 HTTP token characters.
const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_RE = /[\r\n\0]/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

const fail = (error: string): ParseResult<never> => ({ ok: false, error });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateMethod(raw: unknown): ParseResult<string> {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_METHOD_CHARS) {
    return fail("method must be a non-empty string");
  }
  if (!TOKEN_RE.test(raw)) return fail("method contains invalid characters");
  return { ok: true, value: raw };
}

function validateUrl(raw: unknown): ParseResult<string> {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URL_CHARS) {
    return fail("url must be a non-empty string");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fail("url is not a valid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fail("url must use http or https");
  }
  return { ok: true, value: raw };
}

function validateHeader(raw: unknown, index: number): ParseResult<Header> {
  if (!isRecord(raw)) return fail(`headers[${index}] must be an object`);
  const { name, value } = raw;
  if (typeof name !== "string" || name.length === 0 || name.length > MAX_HEADER_NAME_CHARS) {
    return fail(`headers[${index}].name must be a non-empty string`);
  }
  if (!TOKEN_RE.test(name)) return fail(`headers[${index}].name is not a valid header name`);
  if (typeof value !== "string" || value.length > MAX_HEADER_VALUE_CHARS) {
    return fail(`headers[${index}].value must be a string`);
  }
  if (CONTROL_RE.test(value)) return fail(`headers[${index}].value contains invalid characters`);
  return { ok: true, value: { name, value } };
}

function validateHeaders(raw: unknown): ParseResult<Header[]> {
  if (!Array.isArray(raw)) return fail("headers must be an array");
  if (raw.length > MAX_HEADERS) return fail(`headers exceeds ${MAX_HEADERS} entries`);
  const headers: Header[] = [];
  for (let i = 0; i < raw.length; i++) {
    const res = validateHeader(raw[i], i);
    if (!res.ok) return res;
    headers.push(res.value);
  }
  return { ok: true, value: headers };
}

function validateBodyBase64(raw: unknown): ParseResult<string> {
  if (typeof raw !== "string") return fail("bodyBase64 must be a string");
  if (raw.length > MAX_PLUGIN_BODY_BASE64_CHARS) {
    return fail(`bodyBase64 exceeds ${MAX_PLUGIN_BODY_BYTES} byte limit`);
  }
  if (raw.length === 0) return { ok: true, value: "" };
  if (raw.length % 4 !== 0 || !BASE64_RE.test(raw)) {
    return fail("bodyBase64 is not valid base64");
  }
  try {
    const decoded = atob(raw);
    if (decoded.length > MAX_PLUGIN_BODY_BYTES) {
      return fail(`bodyBase64 exceeds ${MAX_PLUGIN_BODY_BYTES} byte limit`);
    }
  } catch {
    return fail("bodyBase64 could not be decoded");
  }
  return { ok: true, value: raw };
}

/** Validates a raw plugin pause-transform return value before applying it to a paused item. */
export function validatePluginResult(raw: unknown): ParseResult<PauseTransformResult | null> {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (!isRecord(raw)) return fail("plugin result must be an object, null, or undefined");

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) return fail(`unexpected property "${key}"`);
  }

  const out: PauseTransformResult = {};
  if (raw["method"] !== undefined) {
    const res = validateMethod(raw["method"]);
    if (!res.ok) return res;
    out.method = res.value;
  }
  if (raw["url"] !== undefined) {
    const res = validateUrl(raw["url"]);
    if (!res.ok) return res;
    out.url = res.value;
  }
  if (raw["headers"] !== undefined) {
    const res = validateHeaders(raw["headers"]);
    if (!res.ok) return res;
    out.headers = res.value;
  }
  if (raw["bodyBase64"] !== undefined) {
    const res = validateBodyBase64(raw["bodyBase64"]);
    if (!res.ok) return res;
    out.bodyBase64 = res.value;
  }
  return { ok: true, value: out };
}
