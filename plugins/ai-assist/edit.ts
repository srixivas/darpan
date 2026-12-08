import type { CredentialRules } from "../../src/shared/credentials";
import { isSecretKey, redactText } from "../../src/shared/redact";
import { PROMPT_BYTE_CAP } from "./prompt";

const PLACEHOLDER = /<secret-(\d+)>/g;
const HEADER_LINE = /^([A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}):[ \t]*(.+)$/gm;
const JSON_PAIR = /("([^"\\\n]{1,100})"\s*:\s*")((?:[^"\\\n]|\\.)*)"/g;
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
    return isPlaceholder(value) || SCHEME_PLACEHOLDER.test(value.trim()) ? value : mask(value);
  };
  const headers = text.replace(HEADER_LINE, (all, name: string, value: string) => {
    const out = headerValue(name, value);
    return out === value ? all : `${name}: ${out}`;
  });
  const json = headers.replace(JSON_PAIR, (all, head: string, key: string, value: string) =>
    value !== "" && isSecretKey(key, rules) && !isPlaceholder(value)
      ? `${head}${mask(value)}"`
      : all,
  );
  return { text: redactText(json, rules, mask), masked: seen.size };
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
