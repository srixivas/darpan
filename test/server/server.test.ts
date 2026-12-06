import { get, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { routes } from "./routes";
import { startTestServer, type TestServer } from "./server";

let srv: TestServer;
beforeAll(async () => {
  srv = await startTestServer({ port: 0, limit: 2 });
});
afterAll(async () => {
  await srv.close();
});
beforeEach(() => {
  srv.reset();
});

function rawContentEncoding(url: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    get(url, (r) => {
      r.resume();
      resolve(r.headers["content-encoding"]);
    }).on("error", reject);
  });
}

function rawHeaders(url: string): Promise<IncomingHttpHeaders> {
  return new Promise((resolve, reject) => {
    get(url, (r) => {
      r.resume();
      resolve(r.headers);
    }).on("error", reject);
  });
}

describe("test server", () => {
  it("binds a real port and reports the url", () => {
    expect(srv.port).toBeGreaterThan(0);
    expect(srv.url).toBe(`http://127.0.0.1:${srv.port}`);
  });

  it("echoes method, path, headers and body", async () => {
    const res = await fetch(`${srv.url}/echo?a=1`, { method: "PATCH", body: "hi" });
    const j = (await res.json()) as { method: string; path: string; bodyBase64: string };
    expect(j.method).toBe("PATCH");
    expect(j.path).toBe("/echo?a=1");
    expect(Buffer.from(j.bodyBase64, "base64").toString()).toBe("hi");
  });

  it("serves json", async () => {
    const res = await fetch(`${srv.url}/json`);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ ok: true, items: [1, 2, 3] });
  });

  it("serves gzip that decodes", async () => {
    const res = await fetch(`${srv.url}/gzip`);
    expect(await res.text()).toBe("hello gzip");
    expect(await rawContentEncoding(`${srv.url}/gzip`)).toBe("gzip");
  });

  it("serves a small gzip body that decodes to 11 MiB", async () => {
    const res = await fetch(`${srv.url}/gzip-large`);
    expect((await res.text()).length).toBe(11 * 1024 * 1024);
    expect(await rawContentEncoding(`${srv.url}/gzip-large`)).toBe("gzip");
  });

  it.each([
    ["gzip", "/chunked-gzip-json"],
    ["br", "/chunked-br-json"],
  ])("serves %s JSON chunked, without Content-Length, that decodes", async (codec, path) => {
    const res = await fetch(`${srv.url}${path}`, { method: "POST", body: "{}" });
    expect(await res.json()).toEqual({ data: { ok: true, name: "alpha", filler: "" } });
    const raw = await rawHeaders(`${srv.url}${path}`);
    expect(raw["content-encoding"]).toBe(codec);
    expect(raw["transfer-encoding"]).toBe("chunked");
    expect(raw["content-length"]).toBeUndefined();
    expect(raw["access-control-allow-origin"]).toBe("*");
  });

  it("serves a chunked gzip JSON that decodes past the 10 MiB cap", async () => {
    const res = await fetch(`${srv.url}/chunked-gzip-json-large`);
    expect((await res.text()).length).toBeGreaterThan(10 * 1024 * 1024);
  });

  it("serves a chunked gzip JSON of 40 MiB decoded", async () => {
    const res = await fetch(`${srv.url}/chunked-gzip-json-huge`);
    expect((await res.text()).length).toBeGreaterThan(40 * 1024 * 1024);
  });

  it("answers the preflight of the chunked routes", async () => {
    const res = await fetch(`${srv.url}/chunked-br-json`, { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toContain("content-type");
  });

  it("serves bytes 0..255", async () => {
    const res = await fetch(`${srv.url}/binary`);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf.length).toBe(256);
    expect(buf[0]).toBe(0);
    expect(buf[255]).toBe(255);
  });

  it("redirects to /json", async () => {
    const res = await fetch(`${srv.url}/redirect`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/json");
  });

  it("sets two cookies", async () => {
    const res = await fetch(`${srv.url}/cookie`);
    expect(res.headers.getSetCookie()).toEqual([
      "session=abc; Path=/; HttpOnly",
      "theme=dark; Path=/",
    ]);
  });

  it("answers CORS preflight and PUT", async () => {
    const pre = await fetch(`${srv.url}/cors`, { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("*");
    expect(pre.headers.get("access-control-allow-methods")).toBe("PUT, POST");
    expect(pre.headers.get("access-control-allow-headers")).toBe("x-custom, content-type");
    const put = await fetch(`${srv.url}/cors`, { method: "PUT", body: "x" });
    expect(put.status).toBe(200);
    expect(put.headers.get("access-control-allow-origin")).toBe("*");
    expect(((await put.json()) as { method: string }).method).toBe("PUT");
  });

  it("counts uploaded bytes", async () => {
    const res = await fetch(`${srv.url}/upload`, { method: "POST", body: new Uint8Array(1000) });
    expect(await res.json()).toEqual({ bytes: 1000 });
  });

  it("rate limits after limit hits until reset", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await fetch(`${srv.url}/limited`)).status);
    expect(codes).toEqual([200, 200, 429]);
    const last = await fetch(`${srv.url}/limited`);
    expect(last.headers.get("retry-after")).toBe("30");
    srv.reset();
    expect((await fetch(`${srv.url}/limited`)).status).toBe(200);
  });

  it("answers 500 on /error", async () => {
    const res = await fetch(`${srv.url}/error`);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("boom");
  });

  it("serves pages and service worker", async () => {
    const page = await fetch(`${srv.url}/page`);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("fetch('/json')");
    const sw = await fetch(`${srv.url}/sw-page`);
    expect(sw.headers.get("content-type")).toContain("text/html");
    expect(await sw.text()).toContain('.register("/sw.js")');
    const js = await fetch(`${srv.url}/sw.js`);
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(await js.text()).toContain("/json?from=sw");
  });

  it("serves a JSON body declared as HTML and a GraphQL endpoint", async () => {
    const m = await fetch(`${srv.url}/mislabeled`);
    expect(m.headers.get("content-type")).toContain("text/html");
    expect(await m.json()).toEqual({ ok: true });
    const g = await fetch(`${srv.url}/graphql`, { method: "POST", body: "{}" });
    expect(await g.json()).toEqual({ data: { ok: true } });
  });

  it("404s unknown routes", async () => {
    expect((await fetch(`${srv.url}/nope`)).status).toBe(404);
  });

  it("records requests and clears them on reset", async () => {
    await fetch(`${srv.url}/echo`, { method: "POST", body: "abc" });
    expect(srv.received).toHaveLength(1);
    expect(srv.received[0]?.method).toBe("POST");
    expect(srv.received[0]?.body.toString()).toBe("abc");
    srv.reset();
    expect(srv.received).toHaveLength(0);
  });

  it("streams server-sent events and keeps the connection open", async () => {
    const ctl = new AbortController();
    const res = await fetch(`${srv.url}/sse`, { signal: ctl.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("data: hello");
    expect(first.done).toBe(false);
    ctl.abort();
  });

  it("survives a throwing handler", async () => {
    routes.set("GET /boom", () => {
      throw new Error("boom");
    });
    try {
      expect((await fetch(`${srv.url}/boom`)).status).toBe(500);
    } finally {
      routes.delete("GET /boom");
    }
    expect((await fetch(`${srv.url}/json`)).status).toBe(200);
  });

  it("survives a client aborting mid-upload", async () => {
    await new Promise<void>((resolve) => {
      const sock = connect(srv.port, "127.0.0.1", () => {
        sock.write("POST /upload HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\npartial");
        setTimeout(() => sock.destroy(), 20);
      });
      sock.on("close", () => resolve());
    });
    expect((await fetch(`${srv.url}/json`)).status).toBe(200);
  });

  it("rejects when the fixed port is already in use", async () => {
    await expect(startTestServer({ port: srv.port })).rejects.toThrow(/EADDRINUSE/);
  });
});
