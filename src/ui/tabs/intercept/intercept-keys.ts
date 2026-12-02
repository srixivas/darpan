import { drop, forward } from "../../state/intercept-actions";
import {
  autoSelectedAt,
  bulkConfirm,
  elsewhereConfirm,
  selectedItem,
  sheetOpen,
} from "../../state/intercept-state";
import { decide, isMacPlatform, isQuiet, type KeyContext } from "./shortcut";

export const mac = isMacPlatform(navigator.platform);

function contextOf(e: KeyboardEvent): KeyContext {
  const t = e.target instanceof Element ? e.target : document.body;
  // The search panel lives inside the editor but is not the message: its keys are its own.
  const inSearch = t.closest(".cm-panels, .cm-search") !== null;
  return {
    isField: t.matches("input, textarea, select"),
    inRawEditor: t.closest(".raw-editor") !== null && !inSearch,
    inPanel: t.closest(".intercept") !== null,
    isBody: t === document.body,
    inList: t.classList.contains("queue-list"),
    noHelp: t.closest(".layout-compact") !== null,
    blocked:
      sheetOpen.value ||
      bulkConfirm.value !== null ||
      elsewhereConfirm.value !== null ||
      document.querySelector(".modal-backdrop") !== null,
  };
}

/** Registered only while the Intercept tab is mounted, so Ctrl/Cmd+D never leaks to other tabs. */
export function onShortcut(e: KeyboardEvent): void {
  if (e.key === "Escape" && sheetOpen.value) {
    sheetOpen.value = false;
    return;
  }
  const ctx = contextOf(e);
  const { action, swallow } = decide(e, ctx, mac);
  // The browser would open its bookmark dialog for Ctrl/Cmd+D.
  if (swallow) e.preventDefault();
  if (!action) return;
  if (action === "help") {
    e.preventDefault();
    sheetOpen.value = !sheetOpen.value;
    return;
  }
  const item = selectedItem();
  if (!item) return;
  // A single key on a response has no "intercept the response" meaning.
  if (action === "forwardIntercept" && ctx.inList && item.stage !== "request") return;
  e.preventDefault();
  // The selection just moved by itself: this key was meant for the item the user was looking at.
  if (isQuiet(Date.now(), autoSelectedAt.value)) return;
  if (action === "drop") drop(item);
  else forward(item, action === "forwardIntercept");
}
