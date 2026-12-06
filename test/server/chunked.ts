import type { ServerResponse } from "node:http";
import { brotliCompressSync, gzipSync } from "node:zlib";
import type { Handler } from "./routes";

// The framing headers are exposed so a cross-origin page can check what Chrome delivered.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "content-length, content-encoding",
};

/** A GraphQL-like JSON document; `filler` pads the decoded size without growing the wire size much. */
export const graphqlBody = (filler = 0): string =>
  JSON.stringify({ data: { ok: true, name: "alpha", filler: "a".repeat(filler) } });

type Codec = "gzip" | "br";

const encode = (codec: Codec, data: string): Buffer =>
  codec === "gzip" ? gzipSync(data) : brotliCompressSync(data);

/**
 * A compressed response sent chunked: no Content-Length, so the decoded size is only known once
 * the body has been read. The encoded bytes are split in three writes to make that real.
 */
function sendChunked(res: ServerResponse, codec: Codec, json: string): void {
  const bytes = encode(codec, json);
  res.writeHead(200, {
    "content-type": "application/json",
    "content-encoding": codec,
    "transfer-encoding": "chunked",
    ...CORS,
  });
  const third = Math.max(1, Math.ceil(bytes.length / 3));
  for (let at = 0; at < bytes.length; at += third) res.write(bytes.subarray(at, at + third));
  res.end();
}

const preflight: Handler = (_req, res) => {
  res.writeHead(204, {
    ...CORS,
    "access-control-allow-methods": "GET, POST",
    "access-control-allow-headers": "content-type",
  });
  res.end();
};

const chunked =
  (codec: Codec, filler = 0): Handler =>
  (_req, res) =>
    sendChunked(res, codec, graphqlBody(filler));

/** 11 MiB decoded: over the 10 MiB body cap, a few KiB on the wire. */
export const LARGE_FILLER = 11 * 1024 * 1024;

/** 40 MiB decoded: far past the cap and the History hard max. */
export const HUGE_FILLER = 40 * 1024 * 1024;

export const chunkedRoutes: [string, Handler][] = [
  ["OPTIONS /chunked-gzip-json", preflight],
  ["OPTIONS /chunked-br-json", preflight],
  ["OPTIONS /chunked-gzip-json-large", preflight],
  ["OPTIONS /chunked-gzip-json-huge", preflight],
  ["ANY /chunked-gzip-json", chunked("gzip")],
  ["ANY /chunked-br-json", chunked("br")],
  ["ANY /chunked-gzip-json-large", chunked("gzip", LARGE_FILLER)],
  ["ANY /chunked-gzip-json-huge", chunked("gzip", HUGE_FILLER)],
];
