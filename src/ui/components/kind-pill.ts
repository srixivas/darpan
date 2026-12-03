import { KIND_KEYS, type KindKey, type KindMismatch, type KindTone } from "../../shared/kind";

export const KIND_TONES: readonly KindTone[] = [...KIND_KEYS, "gql-mutation", "gql-introspection"];

/** The `--pill-*` theme token (without its prefix) that colours each kind. */
const TOKENS: Record<KindTone, string> = {
  graphql: "graphql",
  "gql-mutation": "gql-mutation",
  "gql-introspection": "gql-introspection",
  "json-rpc": "jsonrpc",
  soap: "soap",
  "grpc-web": "grpcweb",
  sse: "sse",
  "websocket-upgrade": "ws",
  json: "json",
  ndjson: "json",
  form: "form",
  multipart: "form",
  xml: "xml",
  html: "html",
  js: "js",
  css: "css",
  image: "image",
  font: "font",
  media: "media",
  wasm: "wasm",
  pdf: "pdf",
  text: "text",
  binary: "bin",
  none: "idle",
  other: "other",
};

export const kindToken = (tone: KindTone): string => TOKENS[tone];

export const KIND_NAMES: Readonly<Record<KindKey, string>> = {
  graphql: "GraphQL",
  "json-rpc": "JSON-RPC",
  soap: "SOAP",
  "grpc-web": "gRPC-web",
  sse: "SSE",
  "websocket-upgrade": "WebSocket",
  json: "JSON",
  ndjson: "NDJSON",
  form: "form",
  multipart: "multipart",
  xml: "XML",
  html: "HTML",
  js: "JS",
  css: "CSS",
  image: "image",
  font: "font",
  media: "media",
  wasm: "wasm",
  pdf: "PDF",
  text: "text",
  binary: "binary",
  none: "none",
  other: "other",
};

export function mismatchText(m: KindMismatch): string {
  const declared = m.declared === null ? "no type declared" : `declared ${m.declared}`;
  return `${declared}, looks like ${m.looks}`;
}
