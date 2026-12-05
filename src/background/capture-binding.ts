import type { Collector } from "./capture/types";
import type { SessionManager } from "./session/manager";

/**
 * Ties capture to the session lifecycle. Capture starts on `attaching` so the first requests of
 * the page are not lost, and stops on any detached/error state.
 */
export function bindCapture(
  manager: Pick<SessionManager, "onState">,
  collector: Pick<Collector, "start" | "setTabTitle">,
): void {
  let running: { tabId: number; stop: () => void } | null = null;

  const ensure = (tabId: number): void => {
    if (running?.tabId === tabId) return;
    // start() supersedes any earlier run, so the old stop needs no call here.
    running = { tabId, stop: collector.start(tabId) };
  };

  manager.onState((s) => {
    if (s.kind === "attaching" || s.kind === "attached") {
      ensure(s.tabId);
      if (s.kind === "attached") collector.setTabTitle(s.title);
      return;
    }
    running?.stop();
    running = null;
  });
}
