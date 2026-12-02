import type { RepeaterResultDto } from "../../shared/dto";
import { continueAt, terminate } from "../intercept/release";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { PreparedRequest } from "./request";

export type ResponseExtra = { statusCode: number; headers: Record<string, string> };

export type HeldPause = {
  target: CdpTarget;
  fetchRequestId: string;
  stage: "request" | "response";
  readingBody: boolean;
};

export const scopedRequestId = (target: CdpTarget, requestId: string): string =>
  `${target.sessionId ?? ""}:${requestId}`;

export type ActiveJob = {
  token: string;
  tabId: number;
  sentAt: number;
  followRedirects: boolean;
  prepared: Extract<PreparedRequest, { ok: true }>;
  cleanUrl: string;
  seenRequest: boolean;
  capturingResponse: boolean;
  awaitingRedirect: boolean;
  needsRedirectWildcard: boolean;
  redirectDispatched: boolean;
  hopCount: number;
  activeFetchRequestId?: string;
  activeScopedRequestId?: string;
  networkId?: string;
  requestExtraHeaders?: Record<string, string>;
  responseExtras: ResponseExtra[];
  protocol?: string;
  heldPause: HeldPause | null;
  settled: boolean;
  timer?: ReturnType<typeof setTimeout>;
  resolve: (result: RepeaterResultDto) => void;
};

export function buildErrorResult(
  sentAt: number,
  nowMs: number,
  error: string,
  warnings: string[] = [],
): RepeaterResultDto {
  return {
    status: 0,
    statusText: "",
    httpVersion: "HTTP/1.1",
    headers: [],
    timings: { sentAt, ms: Math.max(0, nowMs - sentAt) },
    size: 0,
    warnings,
    error,
  };
}

export function takeResponseExtra(job: ActiveJob, statusCode: number): ResponseExtra | undefined {
  const idx = job.responseExtras.findIndex((e) => e.statusCode === statusCode);
  return idx >= 0 ? job.responseExtras.splice(idx, 1)[0] : undefined;
}

export function createActiveJob(params: {
  token: string;
  tabId: number;
  sentAt: number;
  followRedirects: boolean;
  prepared: Extract<PreparedRequest, { ok: true }>;
  cleanUrl: string;
  resolve: (result: RepeaterResultDto) => void;
}): ActiveJob {
  return {
    ...params,
    seenRequest: false,
    capturingResponse: false,
    awaitingRedirect: false,
    needsRedirectWildcard: false,
    redirectDispatched: false,
    hopCount: 0,
    responseExtras: [],
    heldPause: null,
    settled: false,
  };
}

export function releaseHeldOnTimeout(
  cdp: Pick<Cdp, "send">,
  pause: HeldPause | null,
): () => Promise<void> {
  return async () => {
    if (!pause) return;
    // P3b Q7: if a getResponseBody read is in flight, continueResponse hangs Chrome; failRequest releases it.
    if (pause.readingBody) {
      await terminate(cdp, pause.target, pause.fetchRequestId);
      return;
    }
    await cdp
      .send(pause.target, "Fetch.failRequest", {
        requestId: pause.fetchRequestId,
        errorReason: "TimedOut",
      })
      .catch(() => continueAt(cdp, pause.target, pause.fetchRequestId, pause.stage));
  };
}
