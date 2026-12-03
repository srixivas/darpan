/** Stable, exhaustive keys; the UI maps each one to a pill token. */
export const KIND_KEYS = [
  "graphql",
  "json-rpc",
  "soap",
  "grpc-web",
  "sse",
  "websocket-upgrade",
  "json",
  "ndjson",
  "form",
  "multipart",
  "xml",
  "html",
  "js",
  "css",
  "image",
  "font",
  "media",
  "wasm",
  "pdf",
  "text",
  "binary",
  "none",
  "other",
] as const;

export type KindKey = (typeof KIND_KEYS)[number];

export type KindHeaders =
  | Readonly<Record<string, string | readonly string[]>>
  | readonly { readonly name: string; readonly value: string }[];

export type KindBody = string | Uint8Array;

export interface KindInput {
  method?: string | undefined;
  url?: string | undefined;
  headers?: KindHeaders | undefined;
  /** Already decoded; may be truncated by the caller. */
  body?: KindBody | undefined;
}

export type GraphqlOperationType = "query" | "mutation" | "subscription" | "unknown";

export interface GraphqlInfo {
  /** Most dangerous type present: mutation > subscription > query > unknown. */
  operationType: GraphqlOperationType;
  /** Distinct operation types seen, in first-seen order. */
  operationTypes: GraphqlOperationType[];
  /** Operations found across all payloads (at least 1). */
  operationCount: number;
  /** Payloads in the request (1 when not batched). */
  batchSize: number;
  /** Name of the first operation with the reported type; capped at 128 chars. */
  operationName?: string;
  batched: boolean;
  persisted: boolean;
  /** `__schema` or `__type` selected at the top level. */
  introspection: boolean;
}

export interface GraphqlResponseInfo {
  /** Omitted when the body was too large to know. */
  hasErrors?: boolean;
  batched: boolean;
  batchSize: number;
}

interface KindBase {
  kind: KindKey;
  /** Lowercased media type from Content-Type, without parameters. */
  declared: string | null;
  /** Conservative byte-sniff of the first 512 bytes. */
  sniffed: KindKey | null;
  /** Declared type disagrees with a confident sniff. */
  mismatch: boolean;
}

export interface RequestKind extends KindBase {
  graphql?: GraphqlInfo;
}

export interface ResponseKind extends KindBase {
  graphql?: GraphqlResponseInfo;
}

/** Bodies are inspected up to this many bytes; the rest is "unknown". */
export const MAX_INSPECT_BYTES = 64 * 1024;
export const SNIFF_BYTES = 512;
