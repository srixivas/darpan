import { isRecord } from "./body";
import { pickOperation, scanGraphql } from "./graphql-scan";
import type { GraphqlInfo, GraphqlOperationType } from "./types";

const MAX_BATCH_PROBE = 50;
const MAX_QUERY_PARAMS = 64;
const MAX_NAME_LENGTH = 128;
const MAX_EXTENSIONS_LENGTH = 4096;

/** Highest first; used to surface the riskiest operation of a batch. */
const DANGER: readonly GraphqlOperationType[] = ["mutation", "subscription", "query", "unknown"];

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** First occurrence wins; avoids URL/URLSearchParams so this module stays DOM-free. */
export function parseQueryString(qs: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of qs.split("&", MAX_QUERY_PARAMS)) {
    const eq = part.indexOf("=");
    const key = decode(eq < 0 ? part : part.slice(0, eq));
    if (!out.has(key)) out.set(key, eq < 0 ? "" : decode(part.slice(eq + 1)));
  }
  return out;
}

function urlParams(url: string): Map<string, string> {
  const q = url.indexOf("?");
  if (q < 0) return new Map();
  const hash = url.indexOf("#", q);
  return parseQueryString(url.slice(q + 1, hash < 0 ? undefined : hash));
}

/** Names are attacker-controlled and stored per entry: strip control chars and clamp. */
export function cleanName(name: string): string {
  let out = "";
  for (let i = 0; i < name.length && out.length < MAX_NAME_LENGTH; i++) {
    const c = name.charCodeAt(i);
    if (c >= 0x20 && c !== 0x7f) out += name[i];
  }
  return out;
}

function hasPersisted(ext: unknown): boolean {
  if (!isRecord(ext)) return false;
  const pq = ext["persistedQuery"];
  return isRecord(pq) && typeof pq["sha256Hash"] === "string";
}

interface Part {
  type: GraphqlOperationType;
  name?: string;
  count: number;
  persisted: boolean;
  introspection: boolean;
}

function persistedPart(name: string | undefined): Part {
  const part: Part = { type: "unknown", count: 1, persisted: true, introspection: false };
  if (name) part.name = cleanName(name);
  return part;
}

function fromDocument(doc: string, name: string | undefined, persisted: boolean): Part | null {
  const scan = scanGraphql(doc);
  const op = pickOperation(scan.ops, name);
  if (!op) return persisted ? persistedPart(name) : null;
  const opName = op.operationName ?? name;
  const part: Part = {
    type: op.operationType,
    count: scan.ops.length,
    persisted,
    introspection: scan.introspection,
  };
  if (opName) part.name = cleanName(opName);
  return part;
}

function fromPayload(v: unknown, urlHint: boolean): Part | null {
  if (!isRecord(v)) return null;
  const name = typeof v["operationName"] === "string" ? v["operationName"] : undefined;
  const persisted = hasPersisted(v["extensions"]);
  const query = v["query"];
  if (typeof query === "string") return fromDocument(query, name, persisted);
  if (persisted) return persistedPart(name);
  // Relay/Meta style persisted ids; a bare `id` is too generic without a URL hint.
  if (typeof v["documentId"] === "string" || typeof v["doc_id"] === "string") {
    return persistedPart(name);
  }
  if (
    (typeof v["id"] === "string" || typeof v["id"] === "number") &&
    isRecord(v["variables"]) &&
    urlHint
  ) {
    return persistedPart(name);
  }
  return null;
}

function combine(parts: readonly Part[], batched: boolean): GraphqlInfo | null {
  const first = parts[0];
  if (!first) return null;
  const types: GraphqlOperationType[] = [];
  for (const p of parts) if (!types.includes(p.type)) types.push(p.type);
  const top = DANGER.find((t) => types.includes(t)) ?? "unknown";
  const named = parts.find((p) => p.type === top && p.name !== undefined);
  const info: GraphqlInfo = {
    operationType: top,
    operationTypes: types,
    operationCount: parts.reduce((n, p) => n + p.count, 0),
    batchSize: parts.length,
    batched,
    persisted: parts.some((p) => p.persisted),
    introspection: parts.some((p) => p.introspection),
  };
  if (named?.name !== undefined) info.operationName = named.name;
  return info;
}

export function graphqlFromJson(parsed: unknown, url?: string): GraphqlInfo | null {
  const urlHint = url !== undefined && /graphql/i.test(url.slice(0, 2048));
  if (!Array.isArray(parsed)) {
    const part = fromPayload(parsed, urlHint);
    return part ? combine([part], false) : null;
  }
  if (parsed.length === 0) return null;
  const parts: Part[] = [];
  for (const item of parsed.slice(0, MAX_BATCH_PROBE)) {
    const part = fromPayload(item, urlHint);
    if (!part) return null;
    parts.push(part);
  }
  const info = combine(parts, true);
  if (info) info.batchSize = parsed.length;
  return info;
}

export function graphqlFromDocument(doc: string, operationName?: string): GraphqlInfo | null {
  const part = fromDocument(doc, operationName, false);
  return part ? combine([part], false) : null;
}

/** Shared by GET query strings and urlencoded bodies. */
export function graphqlFromParams(params: ReadonlyMap<string, string>): GraphqlInfo | null {
  const query = params.get("query");
  const name = params.get("operationName") ?? undefined;
  let persisted = false;
  const ext = params.get("extensions");
  if (ext && ext.length <= MAX_EXTENSIONS_LENGTH) {
    try {
      persisted = hasPersisted(JSON.parse(ext));
    } catch {
      persisted = false;
    }
  }
  const part = query
    ? fromDocument(query.slice(0, 65536), name, persisted)
    : persisted
      ? persistedPart(name)
      : null;
  return part ? combine([part], false) : null;
}

export function graphqlFromUrl(url: string | undefined): GraphqlInfo | null {
  return url ? graphqlFromParams(urlParams(url)) : null;
}
