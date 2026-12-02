import { parse } from "./query-parse";
import { toPredicate } from "./query-match";
import type { CompileOptions, CompileResult } from "./query-types";

export { MAX_QUERY_CHARS } from "./query-lex";
export { MAX_REGEX_INPUT, globMatch, regexInput } from "./query-match";
export { regexSources } from "./query-sources";
export type {
  CompileOptions,
  CompileResult,
  FilterEntry,
  FilterError,
  Node,
  MatchEnv,
  Predicate,
  Term,
} from "./query-types";

/**
 * Compiles a filter query once into a predicate for history rows. Errors carry offsets into
 * `query`. An empty query matches everything. Reuse the predicate across rows; do not recompile
 * per row.
 */
export function compile(query: string, options: CompileOptions = {}): CompileResult {
  const parsed = parse(query, options.inScope !== undefined);
  if (!parsed.ok) return parsed;
  return { ok: true, ast: parsed.ast, matches: toPredicate(parsed.ast, options) };
}
