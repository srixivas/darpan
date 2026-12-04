import type { CredentialRules } from "../credentials";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import type { Body, Header } from "../http/types";
import { scanJsonSecrets, type Span } from "./json-scan";
import { defaultMask, type Mask } from "./mask";
import { redactText } from "./value-patterns";
import { hasSecretWord, isSecretKey } from "./key-match";

const BOM = String.fromCharCode(0xfeff);

export const PLACEHOLDER = "<redacted>";

const MAX_BODY_BYTES = 1_000_000;
// `k=v&k2=v2` with no whitespace; the key charset keeps prose and XML out.
const FORM_SHAPE = /^[\w.%+~[\]-]*=[^\s&]*(?:&[\w.%+~[\]-]*(?:=[^\s&]*)?)*$/;

export type RedactedBody = {
  body: Body | undefined;
  /** True when the body was replaced by a placeholder because it could not be checked. */
  omitted: boolean;
};

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replaceAll("+", " "));
  } catch {
    return s;
  }
}

function formSpans(src: string, rules?: CredentialRules): Span[] {
  const spans: Span[] = [];
  let pos = 0;
  for (const pair of src.split("&")) {
    const eq = pair.indexOf("=");
    if (eq !== -1 && isSecretKey(safeDecode(pair.slice(0, eq)), rules)) {
      spans.push({ start: pos + eq + 1, end: pos + pair.length });
    }
    pos += pair.length + 1;
  }
  return spans;
}

/** The value a span holds: a JSON string unquoted, a form value decoded, anything else verbatim. */
function spanValue(raw: string, json: boolean): string {
  if (!json) return safeDecode(raw);
  if (!raw.startsWith('"')) return raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "string" ? parsed : raw;
  } catch {
    return raw;
  }
}

function replaceSpans(src: string, spans: readonly Span[], json: boolean, mask: Mask): string {
  let out = "";
  let at = 0;
  for (const s of spans) {
    const masked = mask(spanValue(src.slice(s.start, s.end), json));
    out += src.slice(at, s.start) + (json ? JSON.stringify(masked) : masked);
    at = s.end;
  }
  return out + src.slice(at);
}

const isMultipart = (headers: readonly Header[]): boolean =>
  headers.some(
    (h) =>
      h.name.toLowerCase() === "content-type" &&
      h.value.trim().toLowerCase().startsWith("multipart/"),
  );

/**
 * Redacts credential fields in a request body and fails closed: anything that cannot be checked
 * (multipart, binary, invalid/too deep/huge JSON, free text naming a credential) is replaced by a
 * placeholder. Plain text with no credential-looking word stays as is. Nothing is re-serialised: a
 * body with no match is returned untouched and matches are replaced in the original text.
 */
export function redactBody(
  body: Body | undefined,
  headers: readonly Header[],
  rules?: CredentialRules,
  mask: Mask = defaultMask,
): RedactedBody {
  if (body?.unavailable !== undefined) {
    return {
      body: { ...body, unavailable: redactText(body.unavailable, rules, mask) },
      omitted: false,
    };
  }
  if (!body || body.base64 === "") return { body, omitted: false };
  const bytes = base64ToBytes(body.base64);
  const omit = (): RedactedBody => ({
    body: {
      ...body,
      base64: bytesToBase64(utf8Encode(`<body redacted: ${bytes.length} bytes, not parsed>`)),
    },
    omitted: true,
  });
  // Value-shaped secrets (JWTs, tokens, URL credentials) go even where no key names them.
  const finish = (text: string): RedactedBody => {
    const out = redactText(text, rules, mask);
    return out === src
      ? { body, omitted: false }
      : { body: { ...body, base64: bytesToBase64(utf8Encode(out)) }, omitted: false };
  };
  const src = bytes.includes(0) ? null : utf8Decode(bytes);
  if (src === null || isMultipart(headers) || bytes.length > MAX_BODY_BYTES) return omit();

  const probe = src.replace(/^\uFEFF/, "").trim();
  let spans: Span[] | null;
  let json = false;
  if (/^[{[]/.test(probe)) {
    spans = scanJsonSecrets(src.replace(/^\uFEFF/, ""), rules);
    json = true;
  } else if (FORM_SHAPE.test(probe)) {
    spans = formSpans(src, rules);
  } else {
    return hasSecretWord(src) ? omit() : finish(src);
  }
  if (spans === null) return omit();
  const bom = json && src.startsWith(BOM) ? BOM : "";
  const masked =
    spans.length === 0 ? src : bom + replaceSpans(src.slice(bom.length), spans, json, mask);
  return finish(masked);
}
