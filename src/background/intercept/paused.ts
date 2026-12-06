import type { Protocol } from "devtools-protocol";
import { inlineRequestBody, wireHeaders } from "../capture/convert";
import type { CdpTarget } from "../session/cdp";
import { isPreflight, matches, type Scope } from "../../shared/filter/scope";
import type { HttpRequest } from "../../shared/http";
import type { PausedItem, PausedRecord } from "./types";

export const pausedId = (sessionId: string | undefined, fetchRequestId: string): string =>
  `${sessionId ?? "root"}:${fetchRequestId}`;

/** Fetch.requestPaused (request stage) → queue item. */
export function toPausedItem(
  target: CdpTarget,
  p: Protocol.Fetch.RequestPausedEvent,
  pausedAt: number,
): PausedItem {
  // The fragment never reaches the network, so it is not part of the editable request.
  const request: HttpRequest = {
    method: p.request.method,
    url: p.request.url,
    httpVersion: "HTTP/1.1",
    headers: wireHeaders(p.request.headers),
  };
  const body = inlineRequestBody(p.request);
  if (p.request.postDataEntries?.some((e) => e.bytes === undefined)) {
    // A file-backed part has no bytes here; a partial body must never be forwarded as if complete.
    request.body = {
      base64: "",
      unavailable: "part of the body is not provided by Chrome (file upload)",
    };
  } else if (body) request.body = body;
  else if (p.request.hasPostData) {
    // Chrome omits large bodies from the event; the editor must not present them as empty.
    request.body = { base64: "", unavailable: "not provided by Chrome" };
  }
  const item: PausedItem = {
    id: pausedId(target.sessionId, p.requestId),
    stage: "request",
    fetchRequestId: p.requestId,
    target,
    request,
    resourceType: p.resourceType,
    pausedAt,
  };
  if (p.networkId !== undefined) item.networkId = p.networkId;
  return item;
}

export function toRecord(item: PausedItem, tabId: number): PausedRecord {
  const rec: PausedRecord = { fetchRequestId: item.fetchRequestId, tabId };
  if (item.target.sessionId !== undefined) rec.sessionId = item.target.sessionId;
  if (item.stage === "response") rec.stage = "response";
  // A read in flight may never end (P3b Q7) and a taken stream can't be continued; a restarted
  // worker must fail such a pause, not continue it.
  if (item.mustTerminate || item.readPending || item.streamTaken) rec.terminate = true;
  return rec;
}

/** Any pause after the request was sent: a response, or a network error (`responseErrorReason`). */
export const isResponseStage = (p: Protocol.Fetch.RequestPausedEvent): boolean =>
  p.responseStatusCode !== undefined || p.responseErrorReason !== undefined;

/** CORS preflights (Fetch reports them as XHR) and anything out of scope are never queued. */
export function outOfScope(p: Protocol.Fetch.RequestPausedEvent, scope: Scope): boolean {
  const { url, method, headers } = p.request;
  if (isPreflight({ method, headers })) return true;
  return !matches(scope, { url, method, resourceType: p.resourceType });
}
