import type { Protocol } from "devtools-protocol";
import { getHeader, type Body, type Header } from "../../shared/http";
import { httpVersionFromProtocol, wireHeaders } from "../capture/convert";
import {
  base64ByteLength,
  MAX_BODY_BYTES,
  readResponseBody,
  skipBodyReadReason,
} from "../intercept/response";

const OVERFLOW_WARNING = "Response body too large to hold; request terminated";
const REDIRECT_FOLLOW_STATUSES = new Set([301, 302, 303, 307, 308]);

export function is3xxRedirect(status: number, headers: readonly Header[]): boolean {
  return status >= 300 && status < 400 && getHeader([...headers], "Location") !== undefined;
}

export function isFollowedRedirect(status: number, headers: readonly Header[]): boolean {
  const location = getHeader([...headers], "Location");
  return REDIRECT_FOLLOW_STATUSES.has(status) && location !== undefined && location.trim() !== "";
}

export function buildResponseHeaders(
  p: Protocol.Fetch.RequestPausedEvent,
  extraHeaders?: Record<string, string>,
): Header[] {
  const base = (p.responseHeaders ?? []).map((h) => ({ name: h.name, value: h.value }));
  if (!extraHeaders) return base;
  const wire = wireHeaders(extraHeaders);
  const hasNonCookie = wire.some((h) => h.name.toLowerCase() !== "set-cookie");
  if (hasNonCookie) return wire;
  // Tolerate test fixtures that pass only Set-Cookie in responseReceivedExtraInfo.
  return [...base, ...wire];
}

export function resolveHttpVersion(
  protocol?: string,
  extraHeaders?: Record<string, string>,
): string {
  if (protocol !== undefined) return httpVersionFromProtocol(protocol);
  if (extraHeaders && Object.keys(extraHeaders).some((k) => k.startsWith(":"))) {
    return "HTTP/2";
  }
  return "HTTP/1.1";
}

export type CapturedBody = {
  body?: Body;
  size: number;
  stuck: boolean;
  warnings: string[];
  /** The body was taken as a stream: the pause is released by fulfilling these decoded bytes. */
  taken?: Uint8Array;
  /** The decoded body outgrew the hard max: the request must be failed. */
  overflow?: true;
};

export async function captureResponseBody(
  cdp: Parameters<typeof readResponseBody>[0],
  target: Parameters<typeof readResponseBody>[1],
  p: Protocol.Fetch.RequestPausedEvent,
  opts: {
    method: string;
    status: number;
    headers: readonly Header[];
    maxBodyBytes?: number;
    readTimeoutMs?: number;
  },
): Promise<CapturedBody> {
  if (is3xxRedirect(opts.status, opts.headers)) {
    return { size: 0, stuck: false, warnings: [] };
  }
  if (opts.method.toUpperCase() === "HEAD" || opts.status === 204 || opts.status === 304) {
    return { body: { base64: "" }, size: 0, stuck: false, warnings: [] };
  }
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const skip = skipBodyReadReason(opts.headers, p.resourceType, maxBytes);
  if (skip !== null) {
    return { body: { base64: "", unavailable: skip }, size: 0, stuck: false, warnings: [] };
  }
  const readOpts = {
    maxBytes,
    ...(opts.readTimeoutMs !== undefined && { timeoutMs: opts.readTimeoutMs }),
  };
  const read = await readResponseBody(cdp, target, p.requestId, opts.headers, readOpts);
  const { body, stuck } = read;
  if (read.overflow) {
    return { body, size: 0, stuck: false, overflow: true, warnings: [OVERFLOW_WARNING] };
  }
  if (stuck) {
    return {
      body,
      size: 0,
      stuck: true,
      warnings: ["Response body read timed out; request terminated"],
    };
  }
  const size = body.unavailable === undefined ? base64ByteLength(body.base64) : 0;
  return { body, size, stuck: false, warnings: [], ...(read.bytes && { taken: read.bytes }) };
}
