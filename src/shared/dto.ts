import type { HttpRequest, HttpResponse } from "./http";

/** Plain-data mirrors of the background session/capture types, safe to structured-clone over a port. */

export type ContextTypeDto = "page" | "iframe" | "worker" | "service_worker" | "other";

export type ChildTargetDto = { sessionId: string; type: string; url: string };

export type SessionStateDto =
  | { kind: "detached"; reason?: "user" | "tab-closed" | "restricted" | "replaced" }
  | { kind: "attaching"; tabId: number }
  | { kind: "attached"; tabId: number; title: string; url: string; children: ChildTargetDto[] }
  | { kind: "error"; tabId?: number; message: string };

export type HistorySummaryDto = {
  id: number;
  requestId: string;
  sessionId?: string;
  contextType: ContextTypeDto;
  resourceType: string;
  startedAt: number;
  durationMs?: number;
  mimeType?: string;
  encodedBytes?: number;
  state: "pending" | "complete" | "failed";
  error?: string;
  flags: {
    preflight: boolean;
    fromCache: boolean;
    redirected: boolean;
    requestBodyIncomplete: boolean;
  };
  method: string;
  url: string;
  status?: number;
  responseBytes?: number;
};

export type HistoryEntryDto = Omit<
  HistorySummaryDto,
  "method" | "url" | "status" | "responseBytes"
> & {
  request: HttpRequest;
  response?: HttpResponse;
};
