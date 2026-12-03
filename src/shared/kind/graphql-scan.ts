import type { GraphqlOperationType } from "./types";

export interface GraphqlOperation {
  operationType: Exclude<GraphqlOperationType, "unknown">;
  operationName?: string;
}

export interface GraphqlScan {
  ops: GraphqlOperation[];
  introspection: boolean;
}

const MAX_OPERATIONS = 64;

const isNameStart = (c: number): boolean =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const isNameChar = (c: number): boolean => isNameStart(c) || (c >= 48 && c <= 57);

/**
 * Linear scan for top-level operations. Skips comments, strings, block strings,
 * fragments and everything nested in braces/parens. An operation only counts
 * once its selection set `{` is seen, so prose like "query shoes" is rejected.
 * Not a GraphQL parser.
 */
export function scanGraphql(src: string): GraphqlScan {
  const ops: GraphqlOperation[] = [];
  let introspection = false;
  let depth = 0;
  let inFragment = false;
  let pending: GraphqlOperation | null = null;
  const n = src.length;
  let i = 0;
  while (i < n && ops.length < MAX_OPERATIONS) {
    const c = src.charCodeAt(i);
    if (c === 35) {
      while (i < n && src.charCodeAt(i) !== 10 && src.charCodeAt(i) !== 13) i++;
    } else if (c === 34) {
      if (src.startsWith('"""', i)) {
        const end = src.indexOf('"""', i + 3);
        i = end < 0 ? n : end + 3;
      } else {
        i++;
        while (i < n && src.charCodeAt(i) !== 34 && src.charCodeAt(i) !== 10) {
          i += src.charCodeAt(i) === 92 ? 2 : 1;
        }
        i++;
      }
    } else if (c === 123 || c === 40 || c === 91) {
      if (c === 123 && depth === 0) {
        if (inFragment) inFragment = false;
        else ops.push(pending ?? { operationType: "query" });
        pending = null;
      }
      depth++;
      i++;
    } else if (c === 125 || c === 41 || c === 93) {
      if (depth > 0) depth--;
      i++;
    } else if (c === 64 || c === 36) {
      // Directive and variable names are not operation names.
      i++;
      while (i < n && isNameChar(src.charCodeAt(i))) i++;
    } else if (isNameStart(c) && depth <= 1) {
      const start = i;
      while (i < n && isNameChar(src.charCodeAt(i))) i++;
      const word = src.slice(start, i);
      if (depth === 1) {
        if (word === "__schema" || word === "__type") introspection = true;
      } else if (pending) {
        if (pending.operationName === undefined) pending.operationName = word;
      } else if (!inFragment) {
        if (word === "fragment") inFragment = true;
        else if (word === "query" || word === "mutation" || word === "subscription") {
          pending = { operationType: word };
        } else if (ops.length === 0) {
          return { ops, introspection };
        }
      }
    } else {
      i++;
    }
  }
  return { ops, introspection };
}

/** Pick the named operation if present, else the first. */
export function pickOperation(
  ops: readonly GraphqlOperation[],
  wanted?: string,
): GraphqlOperation | undefined {
  if (wanted) {
    const hit = ops.find((o) => o.operationName === wanted);
    if (hit) return hit;
  }
  return ops[0];
}
