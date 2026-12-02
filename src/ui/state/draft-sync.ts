import { effect } from "@preact/signals";
import { online, send } from "./bg-client";
import { drafts } from "./intercept-state";
import { draftChanges } from "./intercept-store";

/**
 * Tells the background which paused items this window holds an unsent edit of, so other windows
 * can warn before forwarding the original. The background forgets a window's marks when its port
 * closes, so everything is reported again after a reconnect. A draft's presence is reported
 * immediately: waiting for typing to settle leaves a window in which another surface can forward
 * the original and lose the edit. Further keystrokes send nothing because the id is already known.
 */
export function startDraftSync(): () => void {
  let reported: ReadonlySet<string> = new Set();

  function flush(): void {
    if (!online.value) return;
    const now = new Set(drafts.value.keys());
    for (const change of draftChanges(reported, now)) send({ type: "intercept.draft", ...change });
    reported = now;
  }

  const offDrafts = effect(() => {
    void drafts.value;
    flush();
  });
  const offOnline = effect(() => {
    if (!online.value) reported = new Set();
    else flush();
  });
  return () => {
    offDrafts();
    offOnline();
  };
}
