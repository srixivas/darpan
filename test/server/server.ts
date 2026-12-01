import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { routes, type ReceivedRequest, type RouteState } from "./routes";

export type { ReceivedRequest } from "./routes";

export type TestServer = {
  url: string;
  port: number;
  close(): Promise<void>;
  received: ReceivedRequest[];
  reset(): void;
};

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export async function startTestServer(
  opts: { port?: number; limit?: number } = {},
): Promise<TestServer> {
  const received: ReceivedRequest[] = [];
  const state: RouteState = { limit: opts.limit ?? 5, limitedHits: 0 };

  const dispatch = async (incoming: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = incoming.method ?? "GET";
    const path = incoming.url ?? "/";
    const req: ReceivedRequest = {
      method,
      path,
      headers: incoming.headers,
      body: await readBody(incoming),
    };
    received.push(req);
    const route = path.split("?")[0] ?? path;
    const handler = routes.get(`${method} ${route}`) ?? routes.get(`ANY ${route}`);
    if (handler) return handler(req, res, state);
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  };

  const server = createServer((req, res) => {
    dispatch(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    received,
    reset: () => {
      received.length = 0;
      state.limitedHits = 0;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
