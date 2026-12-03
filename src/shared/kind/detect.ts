import { inspectBody, parseJsonBody, type InspectedBody } from "./body";
import {
  graphqlFromDocument,
  graphqlFromJson,
  graphqlFromParams,
  graphqlFromUrl,
  parseQueryString,
} from "./graphql";
import { graphqlFromRequestPrefix, graphqlResponsePrefix } from "./graphql-prefix";
import { graphqlResponseInfo } from "./graphql-response";
import { headerValue, parseMediaType } from "./headers";
import { isJsonRpc } from "./jsonrpc";
import { baseFamily, isMismatch, mimeFamily } from "./mime";
import { sniffKind } from "./sniff";
import type { GraphqlInfo, KindInput, KindKey, RequestKind, ResponseKind } from "./types";

function hasSoapEnvelope(text: string): boolean {
  const head = text.length > 2048 ? text.slice(0, 2048) : text;
  const at = head.indexOf("Envelope");
  if (at < 1) return false;
  const prev = head.charCodeAt(at - 1);
  if (prev !== 60 && prev !== 58) return false;
  return (
    head.includes("schemas.xmlsoap.org/soap/envelope") ||
    head.includes("www.w3.org/2003/05/soap-envelope")
  );
}

interface Common {
  mime: string | null;
  family: KindKey | null;
  body: InspectedBody;
  sniffed: KindKey | null;
  mismatch: boolean;
}

function common(input: KindInput): Common {
  const mime = parseMediaType(headerValue(input.headers, "content-type"));
  const family = mimeFamily(mime);
  const body = inspectBody(input.body);
  const sniffed = body.empty ? null : sniffKind(body.head);
  return {
    mime,
    family,
    body,
    sniffed,
    mismatch: !body.empty && isMismatch(baseFamily(mime), sniffed),
  };
}

interface Base {
  kind: KindKey;
  declared: string | null;
  sniffed: KindKey | null;
  mismatch: boolean;
}

function result<E extends object = object>(c: Common, kind: KindKey, extra?: E): Base & E {
  return { kind, declared: c.mime, sniffed: c.sniffed, mismatch: c.mismatch, ...extra } as Base & E;
}

export function detectRequestKind(input: KindInput): RequestKind {
  try {
    return detectRequest(input);
  } catch {
    return { kind: "other", declared: null, sniffed: null, mismatch: false };
  }
}

function detectRequest(input: KindInput): RequestKind {
  const c = common(input);
  const { mime, body } = c;
  const upgrade = headerValue(input.headers, "upgrade");
  if (upgrade && upgrade.toLowerCase().includes("websocket")) return result(c, "websocket-upgrade");
  if (mime?.startsWith("application/grpc-web")) return result(c, "grpc-web");
  if (
    headerValue(input.headers, "soapaction") !== undefined ||
    mime === "application/soap+xml" ||
    (c.family === "xml" && hasSoapEnvelope(body.text))
  ) {
    return result(c, "soap");
  }

  let gql: GraphqlInfo | null = null;
  let parsed: unknown;
  if (mime === "application/graphql") gql = graphqlFromDocument(body.text);
  else if (mime === "application/x-www-form-urlencoded") {
    gql = graphqlFromParams(parseQueryString(body.text));
  } else if (c.family === "json" || (c.family === null && c.sniffed === "json")) {
    if (body.truncated) gql = graphqlFromRequestPrefix(body.text);
    else {
      parsed = parseJsonBody(body);
      gql = graphqlFromJson(parsed, input.url);
    }
  }
  if (!gql && (input.method ?? "GET").toUpperCase() === "GET") gql = graphqlFromUrl(input.url);
  if (gql) return result(c, "graphql", { graphql: gql });
  if (parsed !== undefined && isJsonRpc(parsed, "request")) return result(c, "json-rpc");

  if (mime === "application/x-www-form-urlencoded") return result(c, "form");
  if (mime?.startsWith("multipart/")) return result(c, "multipart");
  if (c.family === "json" || c.family === "ndjson" || c.family === "xml" || c.family === "text") {
    return result(c, c.family);
  }
  if (c.family === "binary" || c.family === "image" || c.family === "pdf")
    return result(c, "binary");
  if (c.family) return result(c, "other");
  if (body.empty) return result(c, "none");
  return result(
    c,
    c.sniffed === "json" || c.sniffed === "xml"
      ? c.sniffed
      : c.sniffed === "binary"
        ? "binary"
        : "text",
  );
}

function isGraphqlHinted(mime: string | null, url: string | undefined): boolean {
  return (
    mime === "application/graphql-response+json" || (!!url && /graphql/i.test(url.slice(0, 2048)))
  );
}

export function detectResponseKind(input: KindInput): ResponseKind {
  try {
    return detectResponse(input);
  } catch {
    return { kind: "other", declared: null, sniffed: null, mismatch: false };
  }
}

function detectResponse(input: KindInput): ResponseKind {
  const c = common(input);
  const { mime, body } = c;
  if (mime === "text/event-stream") return result(c, "sse");
  if (mime?.startsWith("application/grpc-web")) return result(c, "grpc-web");
  if (mime === "application/soap+xml" || (c.family === "xml" && hasSoapEnvelope(body.text))) {
    return result(c, "soap");
  }
  if (c.family === "json" || (c.family === null && c.sniffed === "json")) {
    const hinted = isGraphqlHinted(mime, input.url);
    if (body.truncated) {
      const partial = hinted ? graphqlResponsePrefix(body.text) : null;
      if (partial)
        return result(c, "graphql", { graphql: { ...partial, batched: false, batchSize: 1 } });
      return result(c, "json");
    }
    const parsed = parseJsonBody(body);
    if (parsed !== undefined) {
      const gql = graphqlResponseInfo(parsed, hinted);
      if (gql) return result(c, "graphql", { graphql: gql });
      if (isJsonRpc(parsed, "response")) return result(c, "json-rpc");
    }
    return result(c, "json");
  }
  if (c.family) return result(c, c.family);
  if (body.empty) return result(c, "none");
  if (c.sniffed && c.sniffed !== "binary") return result(c, c.sniffed);
  return result(c, c.sniffed === "binary" ? "binary" : "text");
}
