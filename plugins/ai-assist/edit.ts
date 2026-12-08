import type { CredentialRules } from "../../src/shared/credentials";
import { isSecretKey, redactText } from "../../src/shared/redact";
import { PROMPT_BYTE_CAP } from "./prompt";

const PLACEHOLDER = /<secret-(\d+)>/g;
// Quoted or indented copies ("> Cookie: ...") and "Name : value" are still header lines.
const HEADER_LINE = /^([ \t>]*)([A-Za-z0-9!#$%&'*+.^_`|~-]{1,100})([ \t]*:[ \t]*)(.+)$/gm;
// A JSON-ish pair with a double or single quoted key and a quoted or bare numeric value.
const JSON_PAIR =
  /(["'])([^"'\\\n]{1,100})\1(\s*:\s*)(?:(["'])((?:[^"'\\\n]|\\.)*)\4|(-?\d[\w.+-]*))/g;
// `key=value` pairs outside any URL, e.g. a pasted form body; the value ends at & ; or whitespace.
const FORM_PAIR = /(^|[\s&;])([^=&;\s"'<>\\/?#]{1,100})=([^&;\s"'<>\\]+)/g;
const isPlaceholder = (v: string): boolean => /^<secret-\d+>$/.test(v.trim());
const COOKIE_HEADER = /^(?:set-)?cookie$/i;
const COOKIE_PAIR = /(^|;\s*)([^=;\s]+)=([^;]*)/g;
const COOKIE_ATTRIBUTES = /^(?:path|domain|expires|max-age|samesite|secure|httponly|partitioned)$/i;
const SCHEME_PLACEHOLDER = /^(?:Bearer|Basic)\s+<secret-\d+>$/i;

export type Remasked = {
  text: string;
  /** Distinct values that looked like secrets and were replaced. */
  masked: number;
};

/**
 * Runs the same value-shape detection used to build the prompt over text the user edited. Existing
 * `<secret-N>` placeholders are kept; new values get fresh numbers so none is confused with another.
 */
export function remaskEdited(text: string, rules?: CredentialRules): Remasked {
  let next = 1;
  for (const m of text.matchAll(PLACEHOLDER)) next = Math.max(next, Number(m[1]) + 1);
  const seen = new Map<string, string>();
  const mask = (value: string): string => {
    if (isPlaceholder(value)) return value;
    const key = value.trim();
    let label = seen.get(key);
    if (label === undefined) {
      label = `<secret-${next++}>`;
      seen.set(key, label);
    }
    return label;
  };
  const headerValue = (name: string, value: string): string => {
    if (COOKIE_HEADER.test(name)) {
      return value.replace(COOKIE_PAIR, (all, sep: string, key: string, v: string) =>
        v === "" || isPlaceholder(v) || COOKIE_ATTRIBUTES.test(key)
          ? all
          : `${sep}${key}=${mask(v)}`,
      );
    }
    if (!isSecretKey(name, rules, "header")) return value;
    if (isPlaceholder(value) || SCHEME_PLACEHOLDER.test(value.trim())) return value;
    const scheme = /^((?:Bearer|Basic)\s+)(\S.*)$/i.exec(value);
    return scheme ? `${scheme[1]}${mask(scheme[2] as string)}` : mask(value);
  };
  const headers = text.replace(
    HEADER_LINE,
    (all, pre: string, name: string, colon: string, value: string) => {
      const out = headerValue(name, value);
      return out === value ? all : `${pre}${name}${colon}${out}`;
    },
  );
  const json = headers.replace(
    JSON_PAIR,
    (
      all,
      kq: string,
      key: string,
      colon: string,
      vq: string | undefined,
      quoted: string | undefined,
      bare: string | undefined,
    ) => {
      const value = quoted ?? bare ?? "";
      if (value === "" || isPlaceholder(value) || !isSecretKey(key, rules)) return all;
      const out = mask(value);
      return `${kq}${key}${kq}${colon}${vq === undefined ? out : `${vq}${out}${vq}`}`;
    },
  );
  const form = json.replace(FORM_PAIR, (all, sep: string, key: string, value: string) =>
    isSecretKey(key, rules) && !isPlaceholder(value) ? `${sep}${key}=${mask(value)}` : all,
  );
  return { text: redactText(form, rules, mask), masked: seen.size };
}

export type EditCheck = { ok: true; bytes: number } | { ok: false; bytes: number; error: string };

/** The cap and emptiness checks every outgoing text passes, edited or not. */
export function checkOutgoing(text: string): EditCheck {
  const bytes = new TextEncoder().encode(text).length;
  if (text.trim() === "") return { ok: false, bytes, error: "The prompt is empty" };
  if (bytes > PROMPT_BYTE_CAP) {
    return {
      ok: false,
      bytes,
      error: `Prompt is ${bytes} bytes, which exceeds the ${PROMPT_BYTE_CAP} byte cap; shorten it`,
    };
  }
  return { ok: true, bytes };
}

export function maskedNotice(n: number): string {
  return `${n} value(s) looked like secrets and were masked — review and Send again`;
}
