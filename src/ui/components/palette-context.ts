import type { Surface } from "../../shared/dto";
import {
  actionRegistry,
  formatShortcutLabel,
  mac,
  type ActionCtxBySurface,
  type ActionRegistry,
  type ActionSurface,
  type CopyActionCallbacks,
  type HeaderActionCtx,
  type HistoryDetailActionCtx,
  type HistoryRowActionCtx,
  type InterceptItemActionCtx,
  type InterceptQueueActionCtx,
  type RepeaterActionCtx,
  type RepeaterTabActionCtx,
} from "../actions";
import { fetchEntry, history, loadedEntry, online } from "../state/bg-client";
import { drawerRequested, selectedHistoryId } from "../state/history-select";
import { historySummaries } from "../state/history-store";
import {
  checkedIds,
  drafts,
  effectiveResponseMode,
  filterText,
  intercept,
  selectedItem,
  wantResponse,
} from "../state/intercept-state";
import { draftText } from "../state/intercept-store";
import { liveQueue, shownIds } from "../state/queue-view";
import { openPluginTab, openSection, type Section } from "../state/nav";
import { pasteCurlTrigger } from "../state/overlay-state";
import { rawFor } from "../state/raw-cache";
import { activeRepeaterTab, repeaterPendingIds } from "../state/repeater-store";
import type { PaletteItem } from "./command-palette-search";

function selectHistoryEntryFromPalette(entryId: number): void {
  openSection("History");
  selectedHistoryId.value = entryId;
  drawerRequested.value = true;
}

function appendSurface<S extends ActionSurface>(
  out: PaletteItem[],
  seen: Set<string>,
  registry: ActionRegistry,
  surface: S,
  ctx: ActionCtxBySurface[S],
): void {
  for (const action of registry.listActions(surface, ctx)) {
    if (seen.has(action.id)) continue;
    seen.add(action.id);
    out.push({
      id: action.id,
      surface,
      action,
      ctx,
      ...(action.shortcut !== undefined
        ? { shortcutLabel: formatShortcutLabel(action.shortcut, mac) }
        : {}),
    });
  }
}

/**
 * Collects evaluated actions (core + plugin-registered) for the currently active tab
 * plus global window header actions.
 */
export function collectPaletteItems(
  activeSection: Section,
  hostSurface: Surface,
  copyCallbacks: CopyActionCallbacks,
  registry: ActionRegistry = actionRegistry,
): PaletteItem[] {
  const out: PaletteItem[] = [];
  const seen = new Set<string>();

  if (activeSection === "Intercept") {
    const item = selectedItem();
    if (item !== undefined) {
      const responsesOff = effectiveResponseMode(intercept.value.state) === "off";
      const loaded = rawFor(item);
      const original = loaded?.raw;
      const currentRaw =
        original === undefined
          ? drafts.value.get(item.id)
          : draftText(drafts.value, item, original);
      const itemCtx: InterceptItemActionCtx = {
        surface: "intercept-item",
        item,
        ...(currentRaw !== undefined ? { raw: currentRaw } : {}),
        canAct: true,
        interceptResponse: !responsesOff && wantResponse.value.has(item.id),
        responsesOff,
        ...copyCallbacks,
      };
      appendSurface(out, seen, registry, "intercept-item", itemCtx);
    }

    const queueCtx: InterceptQueueActionCtx = {
      surface: "intercept-queue",
      totalCount: liveQueue.value.length,
      allIds: () => liveQueue.peek().map((i) => i.id),
      selectedIds: [...checkedIds.value],
      matchingIds: shownIds.value,
      filterText: filterText.value,
    };
    appendSurface(out, seen, registry, "intercept-queue", queueCtx);
  } else if (activeSection === "History") {
    const id = selectedHistoryId.value;
    const loaded = loadedEntry.value;
    const entries = historySummaries(history.value);
    if (id !== null && loaded?.id === id && loaded.entry) {
      const detailCtx: HistoryDetailActionCtx = {
        surface: "history-detail",
        entry: loaded.entry,
        entries,
        fetchEntry,
        selectHistoryEntry: selectHistoryEntryFromPalette,
        openTab: openPluginTab,
        ...copyCallbacks,
      };
      appendSurface(out, seen, registry, "history-detail", detailCtx);
    } else if (id !== null) {
      const summary = entries.find((e) => e.id === id);
      if (summary) {
        const rowCtx: HistoryRowActionCtx = {
          surface: "history-row",
          summary,
          entries,
          fetchEntry,
          selectHistoryEntry: selectHistoryEntryFromPalette,
          openTab: openPluginTab,
          ...copyCallbacks,
        };
        appendSurface(out, seen, registry, "history-row", rowCtx);
      }
    }
  } else if (activeSection === "Repeater") {
    const tab = activeRepeaterTab();
    const sending = tab !== undefined && repeaterPendingIds.value.has(tab.id);
    const repeaterCtx: RepeaterActionCtx = {
      surface: "repeater",
      ...(tab !== undefined ? { tab } : {}),
      sending,
      online: online.value,
      scheme: tab?.scheme ?? "https",
      onOpenPasteCurl: () => {
        pasteCurlTrigger.value += 1;
      },
      ...copyCallbacks,
    };
    appendSurface(out, seen, registry, "repeater", repeaterCtx);

    if (tab !== undefined) {
      const tabCtx: RepeaterTabActionCtx = {
        surface: "repeater-tab",
        tab,
        sending,
        online: online.value,
      };
      appendSurface(out, seen, registry, "repeater-tab", tabCtx);
    }
  }

  const headerCtx: HeaderActionCtx = {
    surface: "header",
    hostSurface,
  };
  appendSurface(out, seen, registry, "header", headerCtx);

  return out;
}
