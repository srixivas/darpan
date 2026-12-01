import type { Cdp } from "./cdp";

const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true } as const;
const FULL_SETUP_TYPES = new Set(["iframe", "worker", "service_worker"]);

/** Root session setup: enable Network and auto-attach children. Never Runtime.enable. */
export async function enableRoot(cdp: Cdp, tabId: number): Promise<void> {
  await cdp.send({ tabId }, "Network.enable");
  await cdp.send({ tabId }, "Target.setAutoAttach", AUTO_ATTACH);
}

/**
 * Child targets are paused waiting for the debugger. All commands are sent at once, because a
 * waiting service worker never answers Network.enable until it has been resumed. A failed child
 * must not affect the root session, so failures are swallowed.
 */
export async function setupChild(
  cdp: Cdp,
  tabId: number,
  sessionId: string,
  type: string,
): Promise<void> {
  const target = { tabId, sessionId };
  const resume = cdp.send(target, "Runtime.runIfWaitingForDebugger");
  if (!FULL_SETUP_TYPES.has(type)) {
    await Promise.allSettled([resume]);
    return;
  }
  await Promise.allSettled([
    cdp.send(target, "Network.enable"),
    cdp.send(target, "Target.setAutoAttach", AUTO_ATTACH),
    resume,
  ]);
}
