import { FIELD_KEYS } from "./query-lex";
import {
  AUTH_FILTER_VALUES,
  CTX_VALUES,
  GQL_OPS,
  HAS_KINDS,
  KIND_FILTER_VALUES,
} from "./query-terms";

export type TokenSpan = { start: number; end: number; text: string };

const MAX_SUGGESTIONS = 12;
const VALUES: Readonly<Record<string, readonly string[]>> = {
  method: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  is: ["edited", "intercepted", "failed", "preflight"],
  has: HAS_KINDS,
  auth: AUTH_FILTER_VALUES,
  kind: KIND_FILTER_VALUES,
  op: GQL_OPS,
  ctx: CTX_VALUES,
  in: ["scope"],
};

const isSpace = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n" || c === "\r";

/** The space-free word around `caret`, without a leading `-` (negation is kept when completing). */
export function tokenAt(query: string, caret: number): TokenSpan {
  let start = caret;
  let end = caret;
  while (start > 0 && !isSpace(query[start - 1])) start--;
  while (end < query.length && !isSpace(query[end])) end++;
  if (query[start] === "-" && start < end) start++;
  return { start, end, text: query.slice(start, end) };
}

/** Completions for the term under the caret: field keys, then known hosts and enumerated values. */
export function suggest(token: string, hosts: readonly string[]): string[] {
  const lower = token.toLowerCase();
  const colon = lower.indexOf(":");
  if (colon < 0) {
    return FIELD_KEYS.filter((k) => k.startsWith(lower))
      .map((k) => `${k}:`)
      .slice(0, MAX_SUGGESTIONS);
  }
  const key = lower.slice(0, colon);
  const prefix = lower.slice(colon + 1);
  const pool = key === "host" ? hosts : (VALUES[key] ?? []);
  return pool
    .filter((v) => v.toLowerCase().startsWith(prefix) && v.toLowerCase() !== prefix)
    .map((v) => `${token.slice(0, colon)}:${v}`)
    .slice(0, MAX_SUGGESTIONS);
}

/** Replaces the term under `caret` with `suggestion`; the caret lands right after it. */
export function applySuggestion(
  query: string,
  caret: number,
  suggestion: string,
): { query: string; caret: number } {
  const { start, end } = tokenAt(query, caret);
  return {
    query: query.slice(0, start) + suggestion + query.slice(end),
    caret: start + suggestion.length,
  };
}
