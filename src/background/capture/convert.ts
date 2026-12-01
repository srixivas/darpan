import type { Protocol } from "devtools-protocol";
import {
  base64ToBytes,
  bytesToBase64,
  utf8Encode,
  type Body,
  type Header,
  type HttpRequest,
  type HttpResponse,
} from "../../shared/http";

/** CDP joins repeated headers (notably Set-Cookie) with "\n". */
export function headersFromCdp(obj: Record<string, string>): Header[] {
  return Object.entries(obj).flatMap(([name, value]) =>
    String(value)
      .split("\n")
      .map((v) => ({ name, value: v })),
  );
}

export function httpVersionFromProtocol(protocol: string | undefined): string {
  if (protocol === undefined) return "HTTP/1.1";
  switch (protocol.toLowerCase()) {
    case "http/1.1":
      return "HTTP/1.1";
    case "h2":
      return "HTTP/2";
    case "h3":
      return "HTTP/3";
    default:
      return protocol.toUpperCase();
  }
}

export function bodyFromCdp(body: string, base64Encoded: boolean): Body {
  return { base64: base64Encoded ? body : bytesToBase64(utf8Encode(body)) };
}

export function isPreflight(type: string | undefined, method: string, headers: Header[]): boolean {
  if (type === "Preflight") return true;
  return (
    method === "OPTIONS" &&
    headers.some((h) => h.name.toLowerCase() === "access-control-request-method")
  );
}

/** Body carried inline on requestWillBeSent, if any. */
export function inlineRequestBody(req: Protocol.Network.Request): Body | undefined {
  const parts = req.postDataEntries?.flatMap((e) => (e.bytes ? [base64ToBytes(e.bytes)] : []));
  if (parts && parts.length > 0) {
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return { base64: bytesToBase64(all) };
  }
  if (req.postData !== undefined) return bodyFromCdp(req.postData, false);
  return undefined;
}

// HTTP/2 pseudo-headers (":authority") are not valid in the raw HTTP/1.1 form the UI renders.
export function wireHeaders(obj: Record<string, string>): Header[] {
  return headersFromCdp(obj).filter((h) => !h.name.startsWith(":"));
}

export function requestFromCdp(
  req: Protocol.Network.Request,
  wire?: Record<string, string>,
): HttpRequest {
  const headers = wireHeaders(wire ?? req.headers);
  return {
    method: req.method,
    url: req.url + (req.urlFragment ?? ""),
    httpVersion: "HTTP/1.1",
    headers,
  };
}

export function responseFromCdp(
  resp: Protocol.Network.Response,
  wire?: Record<string, string>,
): HttpResponse {
  return {
    status: resp.status,
    statusText: resp.statusText,
    httpVersion: httpVersionFromProtocol(resp.protocol),
    headers: wireHeaders(wire ?? resp.headers),
  };
}
