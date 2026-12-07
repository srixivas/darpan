import type { Collector } from "./capture/types";
import type { SessionManager } from "./session/manager";

/** Reports a tab's title when it may have changed (title change or navigation). */
export type TabTitleSource = {
  onTitle(listener: (tabId: number, title: string) => void): void;
  /** Whether a tab is incognito; undefined when it cannot be told (the entries stay "unknown"). */
  isIncognito?(tabId: number): Promise<boolean | undefined>;
};

/**
 * Ties capture to the session lifecycle. Capture starts on `attaching` so the first requests of
 * the page are not lost, and stops on any detached/error state.
 */
export function bindCapture(
  manager: Pick<SessionManager, "onState">,
  collector: Pick<Collector, "start" | "setTabTitle" | "setIncognito">,
  tabs?: TabTitleSource,
): void {
  let running: { tabId: number; stop: () => void } | null = null;

  const ensure = (tabId: number): void => {
    if (running?.tabId === tabId) return;
    // start() supersedes any earlier run, so the old stop needs no call here.
    running = { tabId, stop: collector.start(tabId) };
    // Entries captured before this answers stay unknown, which exports treat as incognito.
    void tabs?.isIncognito?.(tabId).then((incognito) => {
      if (incognito !== undefined && running?.tabId === tabId) collector.setIncognito(incognito);
    });
  };

  // Rows are stamped with the title current when the request was made, so follow it.
  tabs?.onTitle((id, title) => {
    if (running?.tabId === id) collector.setTabTitle(title);
  });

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
