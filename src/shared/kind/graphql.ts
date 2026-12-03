import { isRecord } from "./body";
import { pickOperation, scanGraphqlOperations } from "./graphql-scan";
import type { GraphqlInfo } from "./types";

const MAX_BATCH_PROBE = 50;
const MAX_QUERY_PARAMS = 64;

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** First occurrence wins; avoids URL/URLSearchParams so this module stays DOM-free. */
function queryParams(url: string): Map<string, string> {
  const out = new Map<string, string>();
  const q = url.indexOf("?");
  if (q < 0) return out;
  const hash = url.indexOf("#", q);
  const parts = url.slice(q + 1, hash < 0 ? undefined : hash).split("&", MAX_QUERY_PARAMS);
  for (const part of parts) {
    const eq = part.indexOf("=");
    const key = decode(eq < 0 ? part : part.slice(0, eq));
    if (!out.has(key)) out.set(key, eq < 0 ? "" : decode(part.slice(eq + 1)));
  }
  return out;
}

function hasPersisted(ext: unknown): boolean {
  if (!isRecord(ext)) return false;
  const pq = ext["persistedQuery"];
  return isRecord(pq) && typeof pq["sha256Hash"] === "string";
}

/** One GraphQL-over-HTTP payload: {query?, operationName?, extensions?}. */
function fromPayload(v: unknown): GraphqlInfo | null {
  if (!isRecord(v)) return null;
  const query = v["query"];
  const name = typeof v["operationName"] === "string" ? v["operationName"] : undefined;
  const persisted = hasPersisted(v["extensions"]);
  if (typeof query === "string") {
    const op = pickOperation(scanGraphqlOperations(query), name);
    if (!op) return null;
    const info: GraphqlInfo = { operationType: op.operationType, batched: false, persisted };
    const opName = op.operationName ?? name;
    if (opName !== undefined) info.operationName = opName;
    return info;
  }
  if (persisted) {
    const info: GraphqlInfo = { operationType: "unknown", batched: false, persisted: true };
    if (name !== undefined) info.operationName = name;
    return info;
  }
  return null;
}

export function graphqlFromJson(parsed: unknown): GraphqlInfo | null {
  if (!Array.isArray(parsed)) return fromPayload(parsed);
  if (parsed.length === 0) return null;
  let first: GraphqlInfo | null = null;
  for (const item of parsed.slice(0, MAX_BATCH_PROBE)) {
    const info = fromPayload(item);
    if (!info) return null;
    first ??= info;
  }
  return first ? { ...first, batched: true } : null;
}

export function graphqlFromDocument(doc: string, operationName?: string): GraphqlInfo | null {
  const op = pickOperation(scanGraphqlOperations(doc), operationName);
  if (!op) return null;
  const info: GraphqlInfo = { operationType: op.operationType, batched: false, persisted: false };
  if (op.operationName !== undefined) info.operationName = op.operationName;
  return info;
}

/** GET /graphql?query=...&operationName=...&extensions={...} */
export function graphqlFromUrl(url: string | undefined): GraphqlInfo | null {
  if (!url) return null;
  const params = queryParams(url);
  const query = params.get("query");
  const name = params.get("operationName") ?? undefined;
  let persisted = false;
  const ext = params.get("extensions");
  if (ext && ext.length <= 4096) {
    try {
      persisted = hasPersisted(JSON.parse(ext));
    } catch {
      persisted = false;
    }
  }
  if (query) {
    const info = graphqlFromDocument(query.slice(0, 65536), name);
    return info ? { ...info, persisted } : null;
  }
  if (persisted) {
    const info: GraphqlInfo = { operationType: "unknown", batched: false, persisted: true };
    if (name !== undefined) info.operationName = name;
    return info;
  }
  return null;
}
