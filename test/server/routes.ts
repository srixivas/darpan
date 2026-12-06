import { readFileSync } from "node:fs";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
import { chunkedRoutes } from "./chunked";

export type ReceivedRequest = {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
};

export type RouteState = { limit: number; limitedHits: number };
export type Handler = (req: ReceivedRequest, res: ServerResponse, state: RouteState) => void;

const PAGE_HTML = `<!doctype html><title>page</title><script>fetch('/json')</script>`;
const INITIATOR_HTML = `<!doctype html><title>initiator</title><script src="/initiator-app.js"></script><button id="btn-fetch" type="button" onclick="triggerNamedFetch()">Fetch</button>`;
const INITIATOR_APP_JS = `function triggerNamedFetch() {\n  return fetch('/echo?from=named');\n}\n`;

function staticFile(name: string): string {
  return readFileSync(new URL(`./static/${name}`, import.meta.url), "utf8");
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, { "content-type": type });
  res.end(body);
}

const json = (res: ServerResponse, value: unknown, extra: Record<string, string> = {}): void => {
  res.writeHead(200, { "content-type": "application/json", ...extra });
  res.end(JSON.stringify(value));
};

const echo = (req: ReceivedRequest): Record<string, unknown> => ({
  method: req.method,
  path: req.path,
  headers: req.headers,
  bodyBase64: req.body.toString("base64"),
});

const html =
  (body: string): Handler =>
  (_req, res) =>
    send(res, 200, "text/html", body);

export const routes = new Map<string, Handler>([
  ["ANY /echo", (req, res) => json(res, echo(req))],
  [
    "GET /reflect",
    (req, res) => {
      // Echoes the access_token parameter in several encodings, under neutral keys and a header.
      const token = new URL(req.path, "http://localhost").searchParams.get("access_token") ?? "";
      json(
        res,
        {
          plain: token,
          urlencoded: encodeURIComponent(token),
          nested: JSON.stringify({ inner: token }),
          html: `<a href="/x?ref=${encodeURIComponent(token)}">x</a>`,
        },
        { location: `/landing?ref=${encodeURIComponent(token)}` },
      );
    },
  ],
  ["GET /json", (_req, res) => json(res, { ok: true, items: [1, 2, 3] })],
  [
    "GET /slow",
    (_req, res) => {
      setTimeout(() => json(res, { ok: true, delayed: true }), 2_000);
    },
  ],
  ["POST /graphql", (_req, res) => json(res, { data: { ok: true } })],
  // A JSON body declared as HTML, to exercise the type-mismatch label.
  ["GET /mislabeled", (_req, res) => send(res, 200, "text/html", '{"ok":true}')],
  [
    "GET /gzip",
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(gzipSync("hello gzip"));
    },
  ],
  [
    // 11 MiB of text that crosses the wire as about 11 KiB: over the 10 MiB body cap only once
    // decoded, so it catches size checks that trust the compressed length.
    "GET /gzip-large",
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(gzipSync(Buffer.alloc(11 * 1024 * 1024, "a")));
    },
  ],
  [
    "GET /binary",
    (_req, res) =>
      send(
        res,
        200,
        "application/octet-stream",
        Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
      ),
  ],
  [
    "GET /redirect",
    (_req, res) => {
      res.writeHead(302, { location: "/json" });
      res.end();
    },
  ],
  [
    "GET /cookie",
    (_req, res) => {
      res.writeHead(200, {
        "content-type": "text/plain",
        "set-cookie": ["session=abc; Path=/; HttpOnly", "theme=dark; Path=/"],
      });
      res.end("ok");
    },
  ],
  [
    "OPTIONS /cors",
    (_req, res) => {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "PUT, POST",
        "access-control-allow-headers": "x-custom, content-type",
      });
      res.end();
    },
  ],
  ["PUT /cors", (req, res) => json(res, echo(req), { "access-control-allow-origin": "*" })],
  ["POST /upload", (req, res) => json(res, { bytes: req.body.length })],
  [
    "GET /limited",
    (_req, res, state) => {
      if (++state.limitedHits <= state.limit) return json(res, { ok: true });
      res.writeHead(429, { "retry-after": "30" });
      res.end();
    },
  ],
  ["GET /error", (_req, res) => send(res, 500, "text/plain", "boom")],
  [
    "GET /sse",
    (_req, res) => {
      // Stays open until the client leaves, like a real event stream.
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write("retry: 60000\ndata: hello\n\n");
    },
  ],
  [
    "GET /hang-body",
    (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.flushHeaders();
      res.req.on("close", () => res.end());
    },
  ],
  ["GET /page", html(PAGE_HTML)],
  ["GET /initiator-test", html(INITIATOR_HTML)],
  ["GET /initiator-app.js", (_req, res) => send(res, 200, "text/javascript", INITIATOR_APP_JS)],
  ["GET /sw-page", html(staticFile("sw-page.html"))],
  ["GET /sw.js", (_req, res) => send(res, 200, "text/javascript", staticFile("sw.js"))],
  ...chunkedRoutes,
]);
