import { base64ToBytes, type Body, type Header } from "../http";
import { detectRequestKind, detectResponseKind } from "./detect";
import { MAX_INSPECT_BYTES, type GraphqlOperationType, type KindKey } from "./types";

/** Base64 characters that decode to just over the inspection cap. */
const MAX_BASE64_CHARS = Math.ceil(MAX_INSPECT_BYTES / 3) * 4;
const MAX_NAME = 128;

export type GqlSummary = {
  op: GraphqlOperationType;
  name?: string;
  /** Payloads in a batched request (only when more than one). */
  batch?: number;
  introspection?: true;
  persisted?: true;
};

export type KindMismatch = {
  side: "request" | "response";
  /** Lowercased media type from Content-Type. */
  declared: string | null;
  /** What the first bytes look like. */
  looks: KindKey;
};

/** Small, value-free kind labels for one history row. */
export type KindSummary = {
  req: KindKey;
  res?: KindKey;
  gql?: GqlSummary;
  mismatch?: KindMismatch;
};

type Message = { headers: Header[]; body?: Body | undefined };
type RequestMessage = Message & { method: string; url: string };

function bodyBytes(body: Body | undefined): Uint8Array | undefined {
  if (!body || body.unavailable !== undefined || body.base64 === "") return undefined;
  try {
    return base64ToBytes(body.base64.slice(0, MAX_BASE64_CHARS));
  } catch {
    return undefined;
  }
}

function gqlSummary(g: NonNullable<ReturnType<typeof detectRequestKind>["graphql"]>): GqlSummary {
  const out: GqlSummary = { op: g.operationType };
  if (g.operationName) out.name = g.operationName.slice(0, MAX_NAME);
  if (g.batchSize > 1) out.batch = g.batchSize;
  if (g.introspection) out.introspection = true;
  if (g.persisted) out.persisted = true;
  return out;
}

/** Classifies a request and its response; keeps kind keys and names only, never body values. */
export function summarizeKinds(request: RequestMessage, response?: Message): KindSummary {
  const req = detectRequestKind({ ...request, body: bodyBytes(request.body) });
  const summary: KindSummary = { req: req.kind };
  if (req.graphql) summary.gql = gqlSummary(req.graphql);
  if (req.mismatch && req.sniffed) {
    summary.mismatch = { side: "request", declared: req.declared, looks: req.sniffed };
  }
  if (response) {
    const res = detectResponseKind({
      url: request.url,
      headers: response.headers,
      body: bodyBytes(response.body),
    });
    summary.res = res.kind;
    if (!summary.mismatch && res.mismatch && res.sniffed) {
      summary.mismatch = { side: "response", declared: res.declared, looks: res.sniffed };
    }
  }
  return summary;
}

/** Request kinds that say something about the endpoint; others yield to the response family. */
const REMARKABLE: ReadonlySet<KindKey> = new Set([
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
]);

/** The pill tone: a kind key, or one of the GraphQL specials. */
export type KindTone = KindKey | "gql-mutation" | "gql-introspection";

export type KindLabel = { key: KindKey; text: string; tone: KindTone };

export function kindLabel(s: KindSummary): KindLabel {
  const key = REMARKABLE.has(s.req) ? s.req : (s.res ?? s.req);
  if (key === "graphql" && s.gql) {
    const what = s.gql.introspection ? "introspection" : s.gql.op;
    const op = what === "unknown" ? "" : `·${what}`;
    const tone: KindTone =
      s.gql.op === "mutation"
        ? "gql-mutation"
        : s.gql.introspection
          ? "gql-introspection"
          : "graphql";
    return { key, text: `GraphQL${op}`, tone };
  }
  return { key, text: key === "graphql" ? "GraphQL" : key, tone: key };
}
