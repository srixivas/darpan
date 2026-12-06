import type { Protocol } from "devtools-protocol";
import type { RepeaterResultDto } from "../../shared/dto";
import { continueAt, terminate } from "../intercept/release";
import { fulfilDecoded } from "../intercept/response-edit";
import type { Cdp, CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { scopedRequestId, takeResponseExtra, type ActiveJob, type HeldPause } from "./job";
import { diffWireHeaders } from "./request";
import {
  buildResponseHeaders,
  captureResponseBody,
  isFollowedRedirect,
  resolveHttpVersion,
} from "./response";

const MAX_REDIRECTS = 20;

export type StageContext = {
  cdp: Pick<Cdp, "send">;
  now(): number;
  maxBodyBytes?: number;
  readTimeoutMs?: number;
  byRequestId: Map<string, ActiveJob>;
  byNetworkId: Map<string, ActiveJob>;
  syncPatterns(requireRoot: boolean): Promise<void>;
  settleJob(
    job: ActiveJob,
    result: RepeaterResultDto,
    releasePause?: () => Promise<void>,
  ): Promise<void>;
  errResult(sentAt: number, error: string, warnings?: string[]): RepeaterResultDto;
};

export type StageHandlers = {
  handleRequestStage(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void>;
  handleRedirectHop(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void>;
  handleResponseStage(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void>;
};

export function createStageHandlers(ctx: StageContext): StageHandlers {
  const { cdp, byRequestId, byNetworkId, settleJob, errResult } = ctx;

  function trackScopedRequest(job: ActiveJob, target: CdpTarget, requestId: string): void {
    const key = scopedRequestId(target, requestId);
    if (job.activeScopedRequestId !== undefined && job.activeScopedRequestId !== key) {
      byRequestId.delete(job.activeScopedRequestId);
    }
    job.activeFetchRequestId = requestId;
    job.activeScopedRequestId = key;
    byRequestId.set(key, job);
  }

  async function continueRequest(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
    params: Protocol.Fetch.ContinueRequestRequest,
  ): Promise<void> {
    const pause: HeldPause = {
      target,
      fetchRequestId: p.requestId,
      stage: "request",
      readingBody: false,
    };
    job.heldPause = pause;
    try {
      await cdp.send(target, "Fetch.continueRequest", params);
      if (job.heldPause === pause) job.heldPause = null;
    } catch (err) {
      if (job.heldPause === pause) job.heldPause = null;
      await settleJob(job, errResult(job.sentAt, errorMessage(err), job.prepared.warnings), () =>
        continueAt(cdp, target, p.requestId, "request").then(() => undefined),
      );
    }
  }

  function handleRequestStage(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void> {
    job.seenRequest = true;
    trackScopedRequest(job, target, p.requestId);
    if (p.networkId !== undefined) {
      job.networkId = p.networkId;
      byNetworkId.set(p.networkId, job);
    }
    return continueRequest(job, target, p, {
      requestId: p.requestId,
      url: job.cleanUrl,
      method: job.prepared.method,
      headers: job.prepared.safeHeaders,
      postData: job.prepared.postData,
      interceptResponse: true,
    });
  }

  async function handleRedirectHop(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void> {
    if (p.redirectedRequestId !== undefined) {
      byRequestId.delete(scopedRequestId(target, p.redirectedRequestId));
    }
    job.awaitingRedirect = false;
    job.needsRedirectWildcard = false;
    job.redirectDispatched = false;
    trackScopedRequest(job, target, p.requestId);
    if (p.networkId !== undefined && job.networkId === undefined) {
      job.networkId = p.networkId;
      byNetworkId.set(p.networkId, job);
    }
    const pause: HeldPause = {
      target,
      fetchRequestId: p.requestId,
      stage: "request",
      readingBody: false,
    };
    job.heldPause = pause;
    await ctx.syncPatterns(false).catch(() => undefined);
    if (job.heldPause === pause) job.heldPause = null;
    if (job.settled) return;
    await continueRequest(job, target, p, { requestId: p.requestId, interceptResponse: true });
  }

  async function followRedirectPause(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void> {
    if (job.hopCount >= MAX_REDIRECTS) {
      const warnings = [
        ...job.prepared.warnings,
        ...diffWireHeaders(job.prepared.safeHeaders, job.requestExtraHeaders),
      ];
      await settleJob(job, errResult(job.sentAt, "too many redirects", warnings), () =>
        continueAt(cdp, target, p.requestId, "response").then(() => undefined),
      );
      return;
    }
    job.hopCount++;
    job.awaitingRedirect = true;
    job.needsRedirectWildcard = true;
    job.redirectDispatched = false;
    const pause: HeldPause = {
      target,
      fetchRequestId: p.requestId,
      stage: "response",
      readingBody: false,
    };
    job.heldPause = pause;
    try {
      await ctx.syncPatterns(false);
      if (job.settled) return;
      job.redirectDispatched = true;
      await continueAt(cdp, target, p.requestId, "response");
      if (job.heldPause === pause) job.heldPause = null;
    } catch (err) {
      if (job.heldPause === pause) job.heldPause = null;
      await settleJob(job, errResult(job.sentAt, errorMessage(err), job.prepared.warnings), () =>
        continueAt(cdp, target, p.requestId, "response").then(() => undefined),
      );
    }
  }

  async function handleResponseStage(
    job: ActiveJob,
    target: CdpTarget,
    p: Protocol.Fetch.RequestPausedEvent,
  ): Promise<void> {
    trackScopedRequest(job, target, p.requestId);
    const wasAwaitingRedirect = job.awaitingRedirect || job.needsRedirectWildcard;
    job.awaitingRedirect = false;
    job.needsRedirectWildcard = false;
    job.redirectDispatched = false;

    if (p.responseErrorReason !== undefined) {
      const warnings = [
        ...job.prepared.warnings,
        ...diffWireHeaders(job.prepared.safeHeaders, job.requestExtraHeaders),
      ];
      await settleJob(
        job,
        errResult(job.sentAt, `network error: ${p.responseErrorReason}`, warnings),
        () => continueAt(cdp, target, p.requestId, "request").then(() => undefined),
      );
      return;
    }

    const status = p.responseStatusCode ?? 0;
    const statusText = p.responseStatusText ?? "";
    const extra = job.networkId ? takeResponseExtra(job, status) : undefined;
    const headers = buildResponseHeaders(p, extra?.headers);

    if (job.followRedirects && isFollowedRedirect(status, headers)) {
      await followRedirectPause(job, target, p);
      return;
    }

    if (wasAwaitingRedirect) {
      const pause: HeldPause = {
        target,
        fetchRequestId: p.requestId,
        stage: "response",
        readingBody: false,
      };
      job.heldPause = pause;
      await ctx.syncPatterns(false).catch(() => undefined);
      if (job.heldPause === pause) job.heldPause = null;
      if (job.settled) return;
    }

    job.capturingResponse = true;
    const pause: HeldPause = {
      target,
      fetchRequestId: p.requestId,
      stage: "response",
      readingBody: true,
    };
    job.heldPause = pause;
    const captured = await captureResponseBody(cdp, target, p, {
      method: job.prepared.method,
      status,
      headers,
      ...(ctx.maxBodyBytes !== undefined && { maxBodyBytes: ctx.maxBodyBytes }),
      ...(ctx.readTimeoutMs !== undefined && { readTimeoutMs: ctx.readTimeoutMs }),
    });
    pause.readingBody = false;
    if (job.settled) return;

    // A taken body stream can't be continued: it is fulfilled with the decoded bytes just read.
    const release =
      captured.stuck || captured.overflow
        ? terminate(cdp, target, p.requestId)
        : captured.taken
          ? cdp.send(
              target,
              "Fetch.fulfillRequest",
              fulfilDecoded(p.requestId, { status, statusText, headers }, captured.taken),
            )
          : continueAt(cdp, target, p.requestId, "response");
    await release.catch(() => undefined);
    if (job.heldPause === pause) job.heldPause = null;
    await Promise.resolve();
    if (job.settled) return;

    const lateExtra = extra ?? (job.networkId ? takeResponseExtra(job, status) : undefined);
    const finalHeaders = lateExtra && !extra ? buildResponseHeaders(p, lateExtra.headers) : headers;
    await settleJob(job, {
      status,
      statusText,
      httpVersion: resolveHttpVersion(job.protocol, lateExtra?.headers),
      headers: finalHeaders,
      ...(captured.body !== undefined && { body: captured.body }),
      timings: { sentAt: job.sentAt, ms: Math.max(0, ctx.now() - job.sentAt) },
      size: captured.size,
      warnings: [
        ...job.prepared.warnings,
        ...diffWireHeaders(job.prepared.safeHeaders, job.requestExtraHeaders),
        ...captured.warnings,
      ],
    });
  }

  return { handleRequestStage, handleRedirectHop, handleResponseStage };
}
