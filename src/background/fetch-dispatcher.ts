import type { Protocol } from "devtools-protocol";
import { within } from "./intercept/bounded";
import { continueAt, terminate } from "./intercept/release";
import { createSerial } from "./intercept/serial";
import { CHILD_FETCH_TYPES, fetchTargets, enableOutcome } from "./intercept/targets";
import type { FetchPauseHandler, InterceptFetchBridge } from "./intercept/types";
import type { MarkerSecret } from "./repeater/marker-secret";
import { MARKER_PARAM } from "./repeater/request";
import type { Cdp, CdpTarget } from "./session/cdp";

export type RepeaterPauseHandler = (
  target: CdpTarget,
  event: Protocol.Fetch.RequestPausedEvent,
) => boolean;

export type RepeaterFetchBridge = {
  onPaused(handler: RepeaterPauseHandler): void;
  sync(patterns: Protocol.Fetch.RequestPattern[], opts?: { requireRoot?: boolean }): Promise<void>;
  /** Clears Repeater's patterns without calling Fetch.disable when switching/detaching tabs. */
  clearLocal(): void;
};

export interface FetchDispatcher {
  interceptPort: InterceptFetchBridge;
  repeaterPort: RepeaterFetchBridge;
  childExtras(child: { sessionId: string; type: string }): Array<{
    method: "Fetch.enable";
    params: object;
  }>;
}

const SECRET_WAIT_MS = 2000;
/** A hung iframe or service-worker child must not hold the dispatcher lock for a whole CDP timeout. */
const CHILD_SEND_TIMEOUT_MS = 1500;

type FetchMethod = "Fetch.enable" | "Fetch.disable";

/** True for a URL whose marker param carries Repeater's secret; a page's own `__darpan=` does not. */
function carriesMarker(url: string, secret: string | null): boolean {
  if (secret === null) return false;
  try {
    return new URL(url).searchParams.getAll(MARKER_PARAM).some((v) => v.startsWith(`${secret}.`));
  } catch {
    return false;
  }
}

function mergePatterns(
  intercept: readonly Protocol.Fetch.RequestPattern[],
  repeater: readonly Protocol.Fetch.RequestPattern[],
): Protocol.Fetch.RequestPattern[] {
  const seen = new Set<string>();
  const out: Protocol.Fetch.RequestPattern[] = [];
  for (const p of [...intercept, ...repeater]) {
    const key = `${p.requestStage ?? ""}:${p.resourceType ?? ""}:${p.urlPattern ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/**
 * Coordinates Fetch.enable/disable patterns and Fetch.requestPaused dispatch between Repeater and
 * Intercept. Repeater always sees pauses first so marker requests never enter the Intercept queue.
 */
export function createFetchDispatcher(deps: {
  cdp: Pick<Cdp, "send" | "on">;
  sessions: () => Array<{ target: CdpTarget; type: string }>;
  markerSecret: Pick<MarkerSecret, "peek" | "get">;
  log?: (msg: string, err: unknown) => void;
}): FetchDispatcher {
  const { cdp } = deps;
  const log = deps.log ?? ((msg, err) => console.warn(`[darpan] ${msg}`, err));
  const serial = createSerial();
  let interceptHandler: FetchPauseHandler | null = null;
  let repeaterHandler: RepeaterPauseHandler | null = null;
  let interceptPatterns: Protocol.Fetch.RequestPattern[] = [];
  let repeaterPatterns: Protocol.Fetch.RequestPattern[] = [];

  const sendBounded = (t: CdpTarget, method: FetchMethod, params?: object) => {
    const sent = cdp.send(t, method, params as never);
    return t.sessionId ? within(sent, CHILD_SEND_TIMEOUT_MS, method) : sent;
  };

  /** Returns the ids of attached children whose Fetch.enable failed (strict mode only). */
  async function applyNow(requireRoot: boolean, strict = false): Promise<string[]> {
    const list = mergePatterns(interceptPatterns, repeaterPatterns);
    const targets = fetchTargets(deps.sessions());
    if (list.length > 0) {
      if (requireRoot && targets.length === 0) throw new Error("not attached to a tab");
      const results = await Promise.allSettled(
        targets.map((t) => sendBounded(t, "Fetch.enable", { patterns: list })),
      );
      if (requireRoot && results[0]?.status === "rejected") {
        throw results[0].reason;
      }
      if (!strict) return [];
      const outcome = enableOutcome(targets, results, deps.sessions());
      if (outcome.rootFailure) throw outcome.rootFailure.reason;
      for (const c of outcome.uncovered) log(`Fetch.enable failed on a ${c.type} child`, c.reason);
      return outcome.uncovered.map((c) => c.id);
    }
    await Promise.allSettled(targets.map((t) => sendBounded(t, "Fetch.disable")));
    return [];
  }

  /** The secret, waiting briefly for its first load; null if it never arrives (nothing may hang). */
  async function secretNow(): Promise<string | null> {
    const known = deps.markerSecret.peek();
    if (known !== null) return known;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), SECRET_WAIT_MS);
    });
    try {
      return await Promise.race([deps.markerSecret.get().catch(() => null), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function dispatchUnclaimed(target: CdpTarget, p: Protocol.Fetch.RequestPausedEvent) {
    const stage = p.responseStatusCode !== undefined ? "response" : "request";
    // No live job owns this marker (e.g. the worker restarted mid-send): it must neither reach
    // the server with the marker nor enter the Intercept queue, so fail it at the request stage.
    // Only a URL that mentions the param can be a marker, so other pauses never wait for the secret.
    if (
      stage === "request" &&
      p.request.url.includes(MARKER_PARAM) &&
      carriesMarker(p.request.url, deps.markerSecret.peek() ?? (await secretNow()))
    ) {
      await terminate(cdp, target, p.requestId).catch((err: unknown) =>
        log("orphan marker request fail failed", err),
      );
      return;
    }
    if (interceptHandler) {
      interceptHandler(target, p);
      return;
    }
    await continueAt(cdp, target, p.requestId, stage).catch((err: unknown) =>
      log("unclaimed pause continue failed", err),
    );
  }

  cdp.on("Fetch.requestPaused", (target, p) => {
    if (repeaterHandler?.(target, p)) return;
    void dispatchUnclaimed(target, p);
  });

  return {
    interceptPort: {
      onPaused: (h) => {
        interceptHandler = h;
      },
      sync(patterns, opts) {
        interceptPatterns = patterns;
        return serial(() => applyNow(false, opts?.strict === true));
      },
      reapply() {
        return serial(() =>
          mergePatterns(interceptPatterns, repeaterPatterns).length > 0
            ? applyNow(false).then(() => undefined)
            : Promise.resolve(),
        );
      },
      disable(targets) {
        return serial(async () => {
          if (mergePatterns(interceptPatterns, repeaterPatterns).length === 0) {
            await Promise.allSettled(
              targets.map((t) => Promise.resolve().then(() => sendBounded(t, "Fetch.disable"))),
            );
            return;
          }
          await applyNow(false);
        });
      },
    },
    repeaterPort: {
      onPaused: (h) => {
        repeaterHandler = h;
      },
      sync(patterns, opts) {
        repeaterPatterns = patterns;
        return serial(async () => void (await applyNow(opts?.requireRoot === true)));
      },
      clearLocal() {
        repeaterPatterns = [];
      },
    },
    childExtras(child) {
      if (!CHILD_FETCH_TYPES.has(child.type)) return [];
      const list = mergePatterns(interceptPatterns, repeaterPatterns);
      if (list.length === 0) return [];
      return [{ method: "Fetch.enable", params: { patterns: list } }];
    },
  };
}
