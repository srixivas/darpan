import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";
import type { Cdp, CdpTarget } from "./cdp";

/** An additional command a feature (e.g. intercept) needs on every new child session. */
export type ChildExtra = { method: keyof ProtocolMapping.Commands; params: object };
export type ChildSetupExtras = (child: { sessionId: string; type: string }) => ChildExtra[];

const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true } as const;
const FULL_SETUP_TYPES = new Set(["iframe", "worker", "service_worker"]);

/** Root session setup: enable Network and auto-attach children. Never Runtime.enable. */
export async function enableRoot(cdp: Cdp, tabId: number): Promise<void> {
  await cdp.send({ tabId }, "Network.enable");
  await cdp.send({ tabId }, "Target.setAutoAttach", AUTO_ATTACH);
}

/**
 * Makes Chrome announce the root's children again. Repeating setAutoAttach with the same params
 * re-emits nothing; switching it off detaches every child, and switching it on re-attaches each
 * one with a fresh attachedToTarget (waitingForDebugger false) (P3c spike).
 */
export async function relistChildren(cdp: Pick<Cdp, "send">, tabId: number): Promise<void> {
  await cdp.send({ tabId }, "Target.setAutoAttach", { ...AUTO_ATTACH, autoAttach: false });
  await cdp.send({ tabId }, "Target.setAutoAttach", AUTO_ATTACH);
}

/**
 * Child targets are paused waiting for the debugger. All commands are sent at once, because a
 * waiting service worker never answers Network.enable until it has been resumed. A failed child
 * must not affect the root session, so failures are swallowed. Extras are sent alongside, after
 * the resume, and are equally unable to block it.
 */
export async function setupChild(
  cdp: Cdp,
  tabId: number,
  sessionId: string,
  type: string,
  extras?: ChildSetupExtras,
): Promise<void> {
  const target = { tabId, sessionId };
  const resume = cdp.send(target, "Runtime.runIfWaitingForDebugger");
  const extraSends = sendExtras(cdp, target, extras, { sessionId, type });
  if (!FULL_SETUP_TYPES.has(type)) {
    await Promise.allSettled([resume, ...extraSends]);
    return;
  }
  await Promise.allSettled([
    cdp.send(target, "Network.enable"),
    cdp.send(target, "Target.setAutoAttach", AUTO_ATTACH),
    resume,
    ...extraSends,
  ]);
}

function sendExtras(
  cdp: Cdp,
  target: CdpTarget,
  extras: ChildSetupExtras | undefined,
  child: { sessionId: string; type: string },
): Promise<unknown>[] {
  let list: ChildExtra[];
  try {
    list = extras?.(child) ?? [];
  } catch {
    return [];
  }
  // The method/params pairing is the provider's contract; the wrapper's tuple typing can't express a union.
  const send = cdp.send as (t: CdpTarget, method: string, params: object) => Promise<unknown>;
  return list.map((e) => send(target, e.method, e.params));
}
