import type { PausedItemDto } from "../../../shared/dto";
import {
  DROP_ACTION_ID,
  FORWARD_ACTION_ID,
  FORWARD_INTERCEPT_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  actionRegistry,
  isOverlayBlocked,
  mac,
  type InterceptItemActionCtx,
} from "../../actions";
import {
  autoSelectedAt,
  bulkConfirm,
  drafts,
  effectiveResponseMode,
  elsewhereConfirm,
  intercept,
  selectedItem,
  sheetOpen,
  wantResponse,
} from "../../state/intercept-state";
import { send } from "../../state/bg-client";
import { flushPendingEdit } from "../../state/pending-edit";
import { fetchRaw } from "../../state/raw-cache";
import { decide, runWhenQuiet, type KeyContext } from "./shortcut";

export { mac };

function contextOf(e: KeyboardEvent): KeyContext {
  const t = e.target instanceof Element ? e.target : document.body;
  // The search panel lives inside the editor but is not the message: its keys are its own.
  const inSearch = t.closest(".cm-panels, .cm-search") !== null;
  return {
    isField: t.matches("input, textarea, select"),
    inRawEditor: t.closest(".raw-editor") !== null && !inSearch,
    inPanel: t.closest(".intercept, [data-testid='popup-queue']") !== null,
    isBody: t === document.body,
    inList: t.classList.contains("queue-list") || t.matches("[data-testid='popup-queue-item']"),
    noHelp: t.closest(".layout-compact") !== null,
    blocked:
      sheetOpen.value ||
      bulkConfirm.value !== null ||
      elsewhereConfirm.value !== null ||
      isOverlayBlocked(document),
  };
}

function itemActionCtx(item: PausedItemDto, raw?: string): InterceptItemActionCtx {
  const responsesOff = effectiveResponseMode(intercept.value.state) === "off";
  return {
    surface: "intercept-item",
    item,
    ...(raw !== undefined ? { raw } : {}),
    canAct: true,
    interceptResponse: !responsesOff && wantResponse.value.has(item.id),
    responsesOff,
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
  // The popup renders only the first five items. A shortcut must not act on one it cannot show.
  if (
    ctx.noHelp &&
    !Array.from(document.querySelectorAll<HTMLElement>('[data-testid="popup-queue-item"]')).some(
      (row) => row.dataset.id === item.id,
    )
  )
    return;
  if (action === "sendToRepeater") {
    if (item.stage !== "request") return;
    e.preventDefault();
    // The selection may have moved by itself: act on what is selected once it has settled.
    runWhenQuiet(Date.now(), autoSelectedAt.value, () => {
      const current = selectedItem();
      if (current?.id === item.id) openInRepeater(current);
    });
    return;
  }
  // A single key on a response has no "intercept the response" meaning.
  if (action === "forwardIntercept" && ctx.inList && item.stage !== "request") return;
  e.preventDefault();
  // The selection just moved by itself: this key was meant for the item the user was looking at,
  // so it waits for the selection to settle rather than hitting an item the user has not seen.
  // The item is fixed now: it acts on this item or on nothing, never on a later selection.
  runWhenQuiet(Date.now(), autoSelectedAt.value, () => {
    const current = selectedItem();
    if (current?.id !== item.id) return;
    const actionId =
      action === "drop"
        ? DROP_ACTION_ID
        : action === "forwardIntercept"
          ? FORWARD_INTERCEPT_ACTION_ID
          : FORWARD_ACTION_ID;
    const def = actionRegistry.getAction(actionId);
    const actCtx = itemActionCtx(current);
    if (def && def.enabled(actCtx).ok) {
      void def.run(actCtx);
    }
  });
}

function openInRepeater(item: PausedItemDto): void {
  flushPendingEdit();
  const open = (raw: string): void => {
    const def = actionRegistry.getAction(SEND_TO_REPEATER_ACTION_ID);
    const actCtx = itemActionCtx(item, raw);
    if (def && def.enabled(actCtx).ok) {
      void def.run(actCtx);
    }
  };
  // An unedited item's text is not in the queue: never open a tab before it has arrived.
  const draft = drafts.value.get(item.id);
  if (draft !== undefined) open(draft);
  else void fetchRaw(item, send).then((text) => text && open(text.raw));
}
