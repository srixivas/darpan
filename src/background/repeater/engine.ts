import type { Protocol } from "devtools-protocol";
import type { RepeaterResultDto } from "../../shared/dto";
import { BoundedSet } from "../intercept/bounded-set";
import { isResponseStage } from "../intercept/paused";
import { continueAt } from "../intercept/release";
import { CdpTimeoutError, type CdpTarget } from "../session/cdp";
import { errorMessage } from "../session/state";
import { createIsolatedWorldRunner } from "./isolated-world";
import {
  buildErrorResult,
  createActiveJob,
  releaseHeldOnTimeout,
  scopedRequestId,
  type ActiveJob,
} from "./job";
import { bindRepeaterNetworkEvents, syncRepeaterPatterns } from "./network";
import {
  appendMarker,
  buildRepeaterRequest,
  diffWireHeaders,
  extractMarker,
  schemeFromUrl,
} from "./request";
import { createStageHandlers } from "./stages";
import type { RepeaterDeps, RepeaterEngine, RepeaterSendOptions } from "./types";

const DEFAULT_TIMEOUT_MS = 30_000;
const ABORTED_CAP = 128;

const defaultLog = (msg: string, err: unknown): void => console.warn(`[darpan] ${msg}`, err);

export function createRepeaterEngine(deps: RepeaterDeps): RepeaterEngine {
  const { cdp } = deps;
  const now = deps.now ?? (() => Date.now());
  const { makeToken } = deps;
  const defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = deps.log ?? defaultLog;
  const world = createIsolatedWorldRunner(cdp);

  const activeJobs = new Map<string, ActiveJob>();
  const byRequestId = new Map<string, ActiveJob>();
  const byNetworkId = new Map<string, ActiveJob>();
  const abortedRequestIds = new BoundedSet<string>(ABORTED_CAP);
  const abortedTokens = new BoundedSet<string>(ABORTED_CAP);

  const errResult = (sentAt: number, error: string, warnings: string[] = []) =>
    buildErrorResult(sentAt, now(), error, warnings);

  const syncPatterns = (requireRoot: boolean): Promise<void> =>
    syncRepeaterPatterns(deps, activeJobs, requireRoot);

  async function settleJob(
    job: ActiveJob,
    result: RepeaterResultDto,
    releasePause?: () => Promise<void>,
    skipSync = false,
  ): Promise<void> {
    if (job.settled) return;
    job.settled = true;
    job.awaitingRedirect = false;
    job.needsRedirectWildcard = false;
    job.redirectDispatched = false;
    clearTimeout(job.timer);
    activeJobs.delete(job.token);
    if (job.activeScopedRequestId !== undefined) {
      byRequestId.delete(job.activeScopedRequestId);
      if (result.error !== undefined) abortedRequestIds.add(job.activeScopedRequestId);
    }
    if (result.error !== undefined) abortedTokens.add(job.token);
    if (job.networkId !== undefined) byNetworkId.delete(job.networkId);

    if (releasePause) await releasePause().catch(() => undefined);
    if (!skipSync) {
      await syncPatterns(false).catch((err: unknown) => log("repeater Fetch cleanup failed", err));
    }
    job.resolve(result);
  }

  const stages = createStageHandlers({
    cdp,
    now,
    ...(deps.maxBodyBytes !== undefined && { maxBodyBytes: deps.maxBodyBytes }),
    ...(deps.readTimeoutMs !== undefined && { readTimeoutMs: deps.readTimeoutMs }),
    byRequestId,
    byNetworkId,
    syncPatterns,
    settleJob,
    errResult,
  });

  function handlePaused(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent): boolean {
    if (!("tabId" in target)) return false;
    const scopedId = scopedRequestId(target, p.requestId);

    if (!isResponseStage(p)) {
      const token = extractMarker(p.request.url, activeJobs);
      const job = token !== null ? activeJobs.get(token) : undefined;
      if (job && !job.settled && job.tabId === target.tabId) {
        if (job.seenRequest) {
          void continueAt(cdp, target, p.requestId, "request").catch(() => undefined);
          return true;
        }
        void stages.handleRequestStage(job, target, p);
        return true;
      }
      if (extractMarker(p.request.url, abortedTokens) !== null) {
        abortedRequestIds.add(scopedId);
        void continueAt(cdp, target, p.requestId, "request").catch(() => undefined);
        return true;
      }
      if (p.redirectedRequestId !== undefined) {
        const parentKey = scopedRequestId(target, p.redirectedRequestId);
        const parent = byRequestId.get(parentKey);
        if (parent && !parent.settled && parent.tabId === target.tabId && parent.awaitingRedirect) {
          void stages.handleRedirectHop(parent, target, p);
          return true;
        }
        if (abortedRequestIds.has(parentKey)) {
          abortedRequestIds.add(scopedId);
          void continueAt(cdp, target, p.requestId, "request").catch(() => undefined);
          return true;
        }
      }
      return false;
    }

    const netJob = p.networkId !== undefined ? byNetworkId.get(p.networkId) : undefined;
    const job =
      byRequestId.get(scopedId) ??
      (netJob && netJob.tabId === target.tabId && netJob.awaitingRedirect ? netJob : undefined);
    if (job && !job.settled && job.tabId === target.tabId) {
      void stages.handleResponseStage(job, target, p);
      return true;
    }
    if (abortedRequestIds.has(scopedId)) {
      const stage = p.responseStatusCode !== undefined ? "response" : "request";
      void continueAt(cdp, target, p.requestId, stage).catch(() => undefined);
      return true;
    }
    return false;
  }

  if (deps.fetch) {
    deps.fetch.onPaused(handlePaused);
  } else {
    cdp.on("Fetch.requestPaused", (target, p) => {
      if (handlePaused(target, p)) return;
      const stage = p.responseStatusCode !== undefined ? "response" : "request";
      void continueAt(cdp, target, p.requestId, stage).catch((err: unknown) =>
        log("unclaimed pause continue failed", err),
      );
    });
  }

  bindRepeaterNetworkEvents({ cdp, byNetworkId, settleJob, errResult });

  function settleTabJobs(tabId: number | null, reason: string, skipSync: boolean): void {
    const targets = [...activeJobs.values()].filter((job) => tabId === null || job.tabId === tabId);
    if (targets.length === 0) return;
    if (skipSync) deps.fetch?.clearLocal();
    for (const job of targets) {
      void settleJob(
        job,
        errResult(job.sentAt, reason, job.prepared.warnings),
        undefined,
        skipSync,
      );
    }
  }

  cdp.onDetach((target) => {
    if (target.sessionId || !("tabId" in target)) return;
    world.invalidate(target.tabId);
    settleTabJobs(target.tabId, "debugger detached", false);
  });

  function onSessionChange(tabId: number | null): void {
    if (tabId === null) {
      world.invalidateAll();
      deps.fetch?.clearLocal();
      settleTabJobs(null, "debugger detached", false);
      return;
    }
    world.invalidateExcept(tabId);
    // Switching tabs: old tab is detached by SessionManager; don't send Fetch.disable to the new tab.
    const stale = [...activeJobs.values()].filter((job) => job.tabId !== tabId);
    if (stale.length === 0) return;
    deps.fetch?.clearLocal();
    for (const job of stale) {
      void settleJob(
        job,
        errResult(job.sentAt, "debugger detached", job.prepared.warnings),
        undefined,
        true,
      );
    }
  }

  const failWithPause = (job: ActiveJob, msg: string, warnings: string[]) =>
    settleJob(job, errResult(job.sentAt, msg, warnings), releaseHeldOnTimeout(cdp, job.heldPause));

  async function runFetch(job: ActiveJob, markedUrl: string): Promise<void> {
    try {
      await syncPatterns(true);
      if (job.settled) return;
      const outcome = await world.evaluateFetch(
        job.tabId,
        markedUrl,
        job.followRedirects,
        () => !job.seenRequest && !job.settled,
      );
      if (job.settled) return;
      if (outcome.kind === "eval-error" && (!job.seenRequest || job.awaitingRedirect)) {
        await failWithPause(job, outcome.message, job.prepared.warnings);
        return;
      }
      if (outcome.kind === "fetch-rejected" || outcome.kind === "ok") {
        await Promise.resolve();
        await Promise.resolve();
        if (job.settled) return;
        if (!job.seenRequest) {
          const msg =
            outcome.kind === "fetch-rejected"
              ? `request blocked by page: ${outcome.message}`
              : "request completed without reaching Fetch (bypassed or handled by service worker)";
          await failWithPause(job, msg, job.prepared.warnings);
        } else if (job.awaitingRedirect && job.redirectDispatched) {
          const msg =
            outcome.kind === "fetch-rejected"
              ? `redirect failed: ${outcome.message}`
              : "redirect was not followed by Chrome";
          await failWithPause(job, msg, [
            ...job.prepared.warnings,
            ...diffWireHeaders(job.prepared.safeHeaders, job.requestExtraHeaders),
          ]);
        }
      }
    } catch (err) {
      if (job.settled) return;
      if (err instanceof CdpTimeoutError && job.seenRequest) return;
      await failWithPause(job, errorMessage(err), job.prepared.warnings);
    }
  }

  async function send(raw: string, opts: RepeaterSendOptions): Promise<RepeaterResultDto> {
    const sentAt = now();
    const tabId = deps.tabId();
    if (tabId === null) return errResult(sentAt, "not attached to a tab");

    let tabUrl: string | null | undefined;
    try {
      tabUrl = opts.scheme === undefined ? await deps.tabUrl?.() : undefined;
    } catch (err) {
      // send() must always yield a result so the UI never stays at "Sending...".
      return errResult(sentAt, errorMessage(err));
    }
    if (deps.tabId() !== tabId) return errResult(sentAt, "debugger detached");

    const prepared = buildRepeaterRequest(raw, opts.scheme ?? schemeFromUrl(tabUrl));
    if (!prepared.ok) return errResult(sentAt, prepared.error);

    let token: string;
    try {
      token = await makeToken();
    } catch (err) {
      return errResult(sentAt, errorMessage(err), prepared.warnings);
    }
    if (deps.tabId() !== tabId) return errResult(sentAt, "debugger detached");
    const { cleanUrl, markedUrl } = appendMarker(prepared.url, token);
    const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

    return new Promise<RepeaterResultDto>((resolve) => {
      const job = createActiveJob({
        token,
        tabId,
        sentAt,
        followRedirects: opts.followRedirects,
        prepared,
        cleanUrl,
        resolve,
      });
      activeJobs.set(token, job);
      job.timer = setTimeout(() => {
        const warnings = [
          ...prepared.warnings,
          ...diffWireHeaders(prepared.safeHeaders, job.requestExtraHeaders),
        ];
        void failWithPause(job, `request timed out after ${timeoutMs} ms`, warnings);
      }, timeoutMs);

      void runFetch(job, markedUrl);
    });
  }

  return { send, onSessionChange };
}
