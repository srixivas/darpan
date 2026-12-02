import type { FilterError } from "./query-types";

export const MAX_QUERY_CHARS = 2048;
export const MAX_ERRORS = 8;

export const FIELD_KEYS: readonly string[] = [
  "host",
  "domain",
  "method",
  "status",
  "mime",
  "path",
  "has",
  "is",
  "in",
];

export type Token = {
  kind: "or" | "text" | "regex" | "field";
  neg: boolean;
  /** Lower-case key for `field`. */
  key: string;
  /** Unquoted value; for `regex` the source between the slashes. */
  value: string;
  start: number;
  end: number;
};

const isSpace = (c: string): boolean => c === " " || c === "\t" || c === "\n" || c === "\r";

/**
 * Splits a query into tokens in one pass. Malformed input yields errors and the scan carries on,
 * so one typo does not hide the rest. `-` negates, `"..."` quotes (`\"` and `\\` escape),
 * `key:value` is a field when the key is known (otherwise the word is free text, so URLs work),
 * and a space-free word wrapped in `/.../` is a regex.
 */
export function lex(q: string): { tokens: Token[]; errors: FilterError[] } {
  const tokens: Token[] = [];
  const errors: FilterError[] = [];
  if (q.length > MAX_QUERY_CHARS) {
    return {
      tokens,
      errors: [
        {
          message: `Query is longer than ${MAX_QUERY_CHARS} characters`,
          start: MAX_QUERY_CHARS,
          end: q.length,
        },
      ],
    };
  }
  let i = 0;
  while (i < q.length && errors.length < MAX_ERRORS) {
    if (isSpace(q[i] as string)) {
      i++;
      continue;
    }
    const start = i;
    let neg = false;
    if (q[i] === "-" && i + 1 < q.length && !isSpace(q[i + 1] as string)) {
      neg = true;
      i++;
    }
    const first = q[i] as string;
    if (first === '"') {
      const s = readQuoted(q, i);
      if (!s.ok) errors.push({ message: s.message, start: i, end: s.end });
      else tokens.push({ kind: "text", neg, key: "", value: s.value, start, end: s.end });
      i = s.end;
      continue;
    }
    let end = i;
    while (end < q.length && !isSpace(q[end] as string)) end++;
    const word = q.slice(i, end);
    const colon = word.indexOf(":");
    const key = colon > 0 ? word.slice(0, colon).toLowerCase() : "";
    if (!neg && word === "OR") {
      tokens.push({ kind: "or", neg, key: "", value: word, start, end });
    } else if (FIELD_KEYS.includes(key)) {
      const valueStart = i + colon + 1;
      if (q[valueStart] === '"') {
        const s = readQuoted(q, valueStart);
        if (!s.ok) errors.push({ message: s.message, start: valueStart, end: s.end });
        else tokens.push({ kind: "field", neg, key, value: s.value, start, end: s.end });
        end = s.end;
      } else {
        tokens.push({ kind: "field", neg, key, value: word.slice(colon + 1), start, end });
      }
    } else if (word.length >= 2 && word.startsWith("/") && word.endsWith("/")) {
      tokens.push({ kind: "regex", neg, key: "", value: word.slice(1, -1), start, end });
    } else {
      tokens.push({ kind: "text", neg, key: "", value: word, start, end });
    }
    i = end;
  }
  return { tokens, errors };
}

type Quoted =
  { ok: true; value: string; end: number } | { ok: false; message: string; end: number };

/** Reads the quoted string opening at `at`; it must end at whitespace or the end of the query. */
function readQuoted(q: string, at: number): Quoted {
  let value = "";
  let i = at + 1;
  while (i < q.length) {
    const c = q[i] as string;
    if (c === "\\" && (q[i + 1] === '"' || q[i + 1] === "\\")) {
      value += q[i + 1];
      i += 2;
    } else if (c === '"') {
      const next = q[i + 1];
      if (next !== undefined && !isSpace(next)) {
        return { ok: false, message: "Expected a space after the closing quote", end: i + 1 };
      }
      return { ok: true, value, end: i + 1 };
    } else {
      value += c;
      i++;
    }
  }
  return { ok: false, message: "Unterminated quote", end: q.length };
}
