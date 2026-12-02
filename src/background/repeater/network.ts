import type { Protocol } from "devtools-protocol";
import type { RepeaterResultDto } from "../../shared/dto";
import { fetchTargets } from "../intercept/targets";
import type { Cdp, CdpTarget } from "../session/cdp";
import { releaseHeldOnTimeout, type ActiveJob } from "./job";
import { diffWireHeaders, MARKER_PARAM } from "./request";
import type { RepeaterDeps } from "./types";

export function repeaterPatterns(
  activeJobs: ReadonlyMap<string, ActiveJob>,
): Protocol.Fetch.RequestPattern[] {
  if (activeJobs.size === 0) return [];
  const list: Protocol.Fetch.RequestPattern[] = [
    { urlPattern: `*${MARKER_PARAM}=*`, requestStage: "Request" },
    { urlPattern: `*${MARKER_PARAM}=*`, requestStage: "Response" },
  ];
  for (const job of activeJobs.values()) {
    if (job.needsRedirectWildcard) {
      list.push({ urlPattern: "*", requestStage: "Request" });
      break;
    }
  }
  return list;
}

export async function syncRepeaterPatterns(
  deps: Pick<RepeaterDeps, "cdp" | "tabId" | "sessions" | "fetch">,
  activeJobs: ReadonlyMap<string, ActiveJob>,
  requireRoot: boolean,
): Promise<void> {
  const list = repeaterPatterns(activeJobs);
  if (deps.fetch) {
    await deps.fetch.sync(list, { requireRoot });
    return;
  }
  const tabId = deps.tabId();
  const sessions = deps.sessions
    ? deps.sessions()
    : tabId !== null
      ? [{ target: { tabId } as CdpTarget, type: "page" }]
      : [];
  const targets = fetchTargets(sessions);
  if (list.length > 0) {
    if (requireRoot && targets.length === 0) throw new Error("not attached to a tab");
    const res = await Promise.allSettled(
      targets.map((t) => deps.cdp.send(t, "Fetch.enable", { patterns: list })),
    );
    if (requireRoot && res[0]?.status === "rejected") throw res[0].reason;
    return;
  }
  await Promise.allSettled(targets.map((t) => deps.cdp.send(t, "Fetch.disable")));
}

export function bindRepeaterNetworkEvents(ctx: {
  cdp: Pick<Cdp, "send" | "on">;
  byNetworkId: Map<string, ActiveJob>;
  settleJob(
    job: ActiveJob,
    result: RepeaterResultDto,
    releasePause?: () => Promise<void>,
  ): Promise<void>;
  errResult(sentAt: number, error: string, warnings?: string[]): RepeaterResultDto;
}): void {
  const { cdp, byNetworkId, settleJob, errResult } = ctx;

  function activeNetJob(target: CdpTarget, networkId: string): ActiveJob | undefined {
    if (!("tabId" in target)) return undefined;
    const job = byNetworkId.get(networkId);
    return job && !job.settled && job.tabId === target.tabId ? job : undefined;
  }

  cdp.on("Network.requestWillBeSentExtraInfo", (target, p) => {
    const job = activeNetJob(target, p.requestId);
    if (job && job.requestExtraHeaders === undefined) job.requestExtraHeaders = p.headers;
  });

  cdp.on("Network.responseReceivedExtraInfo", (target, p) => {
    const job = activeNetJob(target, p.requestId);
    if (job) job.responseExtras.push({ statusCode: p.statusCode, headers: p.headers });
  });

  cdp.on("Network.responseReceived", (target, p) => {
    const job = activeNetJob(target, p.requestId);
    if (job && p.response.protocol !== undefined) job.protocol = p.response.protocol;
  });

  cdp.on("Network.loadingFailed", (target, p) => {
    const job = activeNetJob(target, p.requestId);
    if (!job || job.capturingResponse) return;
    if (p.corsErrorStatus && !job.awaitingRedirect) return;
    queueMicrotask(() => {
      if (job.settled || job.capturingResponse) return;
      if (p.corsErrorStatus && !job.awaitingRedirect) return;
      const msg = p.canceled ? `${p.errorText} (canceled)` : p.errorText;
      const detail = p.corsErrorStatus ? `${msg} (${p.corsErrorStatus.corsError})` : msg;
      const warnings = [
        ...job.prepared.warnings,
        ...diffWireHeaders(job.prepared.safeHeaders, job.requestExtraHeaders),
      ];
      void settleJob(
        job,
        errResult(job.sentAt, `network error: ${detail}`, warnings),
        releaseHeldOnTimeout(cdp, job.heldPause),
      );
    });
  });
}
