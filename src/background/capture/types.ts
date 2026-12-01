import type { HttpRequest, HttpResponse } from "../../shared/http";

export type EntryState = "pending" | "complete" | "failed";

export type HistoryEntry = {
  /** Monotonically increasing per service-worker lifetime. */
  id: number;
  /** Network requestId (== Fetch networkId); the merge key per root debuggee. */
  requestId: string;
  /** Session that reported the Network events (page, frame, worker or SW context). */
  sessionId?: string;
  contextType: "page" | "iframe" | "worker" | "service_worker" | "other";
  resourceType: string;
  /** Epoch ms (wallTime * 1000). */
  startedAt: number;
  durationMs?: number;
  request: HttpRequest;
  response?: HttpResponse;
  mimeType?: string;
  encodedBytes?: number;
  state: EntryState;
  error?: string;
  flags: {
    preflight: boolean;
    fromCache: boolean;
    redirected: boolean;
    requestBodyIncomplete: boolean;
  };
};

export type HistorySummary = Omit<HistoryEntry, "request" | "response"> & {
  method: string;
  url: string;
  status?: number;
  responseBytes?: number;
};

export function toSummary(e: HistoryEntry): HistorySummary {
  const { request, response, ...rest } = e;
  const summary: HistorySummary = { ...rest, method: request.method, url: request.url };
  if (response) summary.status = response.status;
  if (e.encodedBytes !== undefined) summary.responseBytes = e.encodedBytes;
  return summary;
}
