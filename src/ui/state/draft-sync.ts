import { effect } from "@preact/signals";
import { online, send } from "./bg-client";
import { drafts } from "./intercept-state";
import { draftChanges } from "./intercept-store";

/** Drafts are reported once typing settles; only "has a draft or not" is sent, never the text. */
export const DRAFT_SYNC_MS = 300;

/**
 * Tells the background which paused items this window holds an unsent edit of, so other windows
 * can warn before forwarding the original. The background forgets a window's marks when its port
 * closes, so everything is reported again after a reconnect.
 */
export function startDraftSync(): () => void {
  let reported: ReadonlySet<string> = new Set();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    timer = undefined;
    if (!online.value) return;
    const now = new Set(drafts.value.keys());
    for (const change of draftChanges(reported, now)) send({ type: "intercept.draft", ...change });
    reported = now;
  }

  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(flush, DRAFT_SYNC_MS);
  };

  const offDrafts = effect(() => {
    void drafts.value;
    schedule();
  });
  const offOnline = effect(() => {
    if (!online.value) reported = new Set();
    else schedule();
  });
  return () => {
    offDrafts();
    offOnline();
    clearTimeout(timer);
  };
}
