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
  return rec;
}

/**
 * Pauses released without queueing: response-stage ones (never requested here, so continuing is
 * purely defensive), CORS preflights (Fetch reports them as XHR) and anything out of scope.
 */
export function autoContinues(p: Protocol.Fetch.RequestPausedEvent, scope: Scope): boolean {
  const { url, method, headers } = p.request;
  const responseStage = p.responseStatusCode !== undefined || p.responseErrorReason !== undefined;
  if (responseStage || isPreflight({ method, headers })) return true;
  return !matches(scope, { url, method, resourceType: p.resourceType });
}
