import type { Node } from "./query-types";

/** The distinct `re:` patterns a query uses. */
export function regexSources(ast: Node | null): string[] {
  const out = new Set<string>();
  const walk = (n: Node): void => {
    if (n.t === "regex") out.add(n.source);
    else if (n.t === "not") walk(n.item);
    else if (n.t === "and" || n.t === "or") n.items.forEach(walk);
  };
  if (ast) walk(ast);
  return [...out];
}
