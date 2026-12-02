import { MAX_ERRORS, lex } from "./query-lex";
import { buildTerm, errorAt } from "./query-terms";
import type { FilterError, Node } from "./query-types";

export type ParseResult = { ok: true; ast: Node | null } | { ok: false; errors: FilterError[] };

/**
 * Grammar: `query = and ("OR" and)*`, `and = term+` (implicit AND, so AND binds tighter than OR),
 * `term = "-"? (field | regex | text)`. An empty query parses to `null`, which matches everything.
 */
export function parse(query: string, inScopeAvailable: boolean): ParseResult {
  const { tokens, errors } = lex(query);
  const groups: Node[][] = [[]];
  tokens.forEach((tok) => {
    if (errors.length >= MAX_ERRORS) return;
    const group = groups[groups.length - 1] as Node[];
    if (tok.kind === "or") {
      if (group.length === 0) errors.push(errorAt(tok, "OR needs a term before it"));
      groups.push([]);
      return;
    }
    const built = buildTerm(tok, inScopeAvailable);
    if ("error" in built) {
      errors.push(errorAt(tok, built.error));
      group.push({ t: "text", value: "" });
      return;
    }
    group.push(tok.neg ? { t: "not", item: built.term } : built.term);
  });
  const tail = tokens[tokens.length - 1];
  if (tail?.kind === "or" && errors.length < MAX_ERRORS) {
    errors.push(errorAt(tail, "OR needs a term after it"));
  }
  if (errors.length > 0) return { ok: false, errors };
  const ors = groups.filter((g) => g.length > 0).map(collapse);
  if (ors.length === 0) return { ok: true, ast: null };
  return { ok: true, ast: ors.length === 1 ? (ors[0] as Node) : { t: "or", items: ors } };
}

const collapse = (items: Node[]): Node =>
  items.length === 1 ? (items[0] as Node) : { t: "and", items };
