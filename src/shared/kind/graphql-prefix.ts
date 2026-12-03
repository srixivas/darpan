import { cleanName } from "./graphql";
import { scanGraphql } from "./graphql-scan";
import type { GraphqlInfo } from "./types";

const PREFIX_CHARS = 4096;

function skipWs(s: string, from: number): number {
  let i = from;
  while (i < s.length && (s[i] === " " || s[i] === "\n" || s[i] === "\r" || s[i] === "\t")) i++;
  return i;
}

/** Value of the first `"key"` string in the prefix, JSON-unescaped; stops at the prefix end. */
function stringValue(head: string, key: string): string | undefined {
  const at = head.indexOf(`"${key}"`);
  if (at < 0) return undefined;
  let i = skipWs(head, at + key.length + 2);
  if (head[i] !== ":") return undefined;
  i = skipWs(head, i + 1);
  if (head[i] !== '"') return undefined;
  const start = ++i;
  while (i < head.length && head[i] !== '"') i += head[i] === "\\" ? 2 : 1;
  const raw = head.slice(start, Math.min(i, head.length));
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    try {
      return JSON.parse(`"${raw.replace(/\\$/, "")}"`) as string;
    } catch {
      return undefined;
    }
  }
}

/**
 * Request bodies over the parse cap: read the leading `"query"` string from the prefix.
 * Variables are usually the large part and come last, so the operation is still visible.
 */
export function graphqlFromRequestPrefix(text: string): GraphqlInfo | null {
  const head = text.slice(0, PREFIX_CHARS);
  if (head[skipWs(head, 0)] !== "{") return null;
  const query = stringValue(head, "query");
  if (query === undefined) return null;
  const scan = scanGraphql(query);
  const op = scan.ops[0];
  if (!op) return null;
  const name = stringValue(head, "operationName") ?? op.operationName;
  const info: GraphqlInfo = {
    operationType: op.operationType,
    operationTypes: [op.operationType],
    operationCount: scan.ops.length,
    batchSize: 1,
    batched: false,
    persisted: head.includes('"persistedQuery"'),
    introspection: scan.introspection,
  };
  if (name) info.operationName = cleanName(name);
  return info;
}

/** Response bodies over the parse cap: only a leading `{"data"` or `{"errors"` key counts. */
export function graphqlResponsePrefix(text: string): { hasErrors?: boolean } | null {
  const head = text.slice(0, PREFIX_CHARS);
  let i = skipWs(head, 0);
  if (head[i] !== "{") return null;
  i = skipWs(head, i + 1);
  if (head.startsWith('"data"', i)) return {};
  if (head.startsWith('"errors"', i)) {
    const j = skipWs(head, skipWs(head, i + 8) + 1);
    return head[j] === "[" && head[skipWs(head, j + 1)] !== "]" ? { hasErrors: true } : {};
  }
  return null;
}
