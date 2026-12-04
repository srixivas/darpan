import { bytesToBase64, utf8Encode } from "../http/bytes";

/** Below this, or for bare scalars, a value would match ordinary text; only key-based masking applies. */
const MIN_SCRUB_LENGTH = 6;
const SCALAR = /^(?:true|false|null|\d{1,8})$/i;

export const isScrubbable = (value: string): boolean =>
  value.length >= MIN_SCRUB_LENGTH && !SCALAR.test(value);

const lowerHex = (s: string): string => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
const strictPercent = (s: string): string =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function htmlEscape(s: string): string[] {
  const base = s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return [base.replace(/'/g, "&#39;"), base.replace(/'/g, "&#x27;"), base];
}

/** Every form a value is likely to be echoed in: raw, percent, form, JSON, HTML and base64. */
export function variantsOf(value: string): string[] {
  const plain = value.replace(/^(["'])(.*)\1$/s, "$2");
  const out = new Set<string>();
  for (const v of plain === value ? [value] : [value, plain]) {
    const pct = encodeURIComponent(v);
    const strict = strictPercent(v);
    const json = JSON.stringify(v).slice(1, -1);
    const b64 = bytesToBase64(utf8Encode(v));
    const forms = [
      v,
      pct,
      lowerHex(pct),
      strict,
      lowerHex(strict),
      pct.replaceAll("%20", "+"),
      lowerHex(pct).replaceAll("%20", "+"),
      encodeURIComponent(pct),
      json,
      json.replaceAll("/", "\\/"),
      JSON.stringify(json).slice(1, -1),
      JSON.stringify(json.replaceAll("/", "\\/")).slice(1, -1),
      ...htmlEscape(v),
      b64,
      b64.replace(/=+$/, ""),
      b64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""),
    ];
    for (const f of forms) if (f.length >= MIN_SCRUB_LENGTH) out.add(f);
  }
  return [...out];
}
