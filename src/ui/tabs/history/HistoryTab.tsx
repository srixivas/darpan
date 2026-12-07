import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import {
  SEND_TO_REPEATER_ACTION_ID,
  actionRegistry,
  isOverlayBlocked,
  mac,
  type HistoryDetailActionCtx,
  type HistoryRowActionCtx,
} from "../../actions";
import { BundleDialog } from "../../components/BundleDialog";
import { ActionMenu } from "../../components/ActionMenu";
import { useContextMenu } from "../../components/use-context-menu";
import { useCopyActions } from "../../components/use-copy-actions";
import { ROW_HEIGHT, VirtualTable } from "../../components/VirtualTable";
import {
  clearHistory,
  fetchEntry,
  history,
  loadedEntry,
  send,
  synced,
} from "../../state/bg-client";
import { bundleDialogFor } from "../../state/bundle-export";
import { credentialValueFilter, filterInput, visibleIds } from "../../state/history-filter";
import { drawerRequested, selectedHistoryId } from "../../state/history-select";
import { historySummaries } from "../../state/history-store";
import { openPluginTab, openSection } from "../../state/nav";
import {
  loadTabColumn,
  setTabColumn,
  showTabColumn,
  TAB_COLUMN_MIN_WIDTH,
} from "../../state/tab-column";
import { useWidth } from "../../state/use-width";
import { DetailPane } from "./DetailPane";
import { drawerReducer } from "./drawer-state";
import { FilterBar } from "./FilterBar";
import { HistoryHeader, HistoryRow } from "./HistoryRow";

function select(id: number): void {
  selectedHistoryId.value = id;
}

function selectHistoryEntryFromAction(id: number): void {
  openSection("History");
  selectedHistoryId.value = id;
  drawerRequested.value = true;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const ids = visibleIds.value;
  if (ids.length === 0) return;
  e.preventDefault();
  const at = selectedHistoryId.value === null ? -1 : ids.indexOf(selectedHistoryId.value);
  const next = e.key === "ArrowDown" ? Math.min(ids.length - 1, at + 1) : Math.max(0, at - 1);
  select(ids[next] as number);
  // Keep focus on the table container so it is not stranded on an unselected or unmounted row.
  if (e.target !== e.currentTarget && e.currentTarget instanceof HTMLElement) {
    e.currentTarget.focus();
  }
}

export function HistoryTab({ narrow = false }: { narrow?: boolean }) {
  const { byId } = history.value;
  const ids = visibleIds.value;
  const total = history.value.ids.length;
  // Local on purpose: remounting or changing layout must not re-open a stale drawer.
  const [open, dispatch] = useReducer(drawerReducer, false);
  const rowMenu = useContextMenu<number>();
  const rowCopy = useCopyActions(rowMenu.menu?.data ?? -1);
  const listRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const closeDrawer = () => dispatch({ type: "close" });
  useEffect(() => dispatch({ type: "layout", narrow }), [narrow]);
  useEffect(() => void loadTabColumn(), []);
  const [rootRef, paneWidth] = useWidth<HTMLDivElement>();
  const tabColumnFits = !narrow && paneWidth >= TAB_COLUMN_MIN_WIDTH;
  const hiddenRef = useRef(false);
  const wantsDrawer = drawerRequested.value;
  // Consumed once, so a later layout change cannot re-open it. Runs after the layout effect.
  useEffect(() => {
    if (!wantsDrawer) return;
    drawerRequested.value = false;
    // Another surface asked for an entry the filter hides: show it rather than a blank panel.
    if (hiddenRef.current) {
      filterInput.value = "";
      credentialValueFilter.value = null;
    }
    dispatch({ type: "focus", narrow });
  }, [wantsDrawer, narrow]);
  const selected = selectedHistoryId.value;
  // The selection survives a filter that hides it (the filter may be mid-edit), but the detail
  // must not claim a row the list does not show.
  const hidden = selected !== null && byId.has(selected) && !ids.includes(selected);
  const showDrawer = narrow && open && selected !== null && !hidden;

  function restoreRowFocus(rowId: number, origin: HTMLElement | null): void {
    if (origin?.isConnected) {
      origin.focus();
      return;
    }
    const list = listRef.current;
    const rowCell = () => list?.querySelector<HTMLElement>(`[data-id='${rowId}'] [tabindex]`);
    const existing = rowCell();
    if (existing) {
      existing.focus();
      return;
    }
    const scroller = list?.querySelector<HTMLElement>("[role='rowgroup']");
    scroller?.focus();
    const index = visibleIds.value.indexOf(rowId);
    if (scroller && index >= 0) {
      scroller.scrollTop = index * ROW_HEIGHT;
      let attempts = 0;
      const focusRevealedRow = (): void => {
        if (listRef.current !== list) return;
        const cell = rowCell();
        if (cell) cell.focus();
        else if (++attempts < 3) requestAnimationFrame(focusRevealedRow);
      };
      requestAnimationFrame(focusRevealedRow);
    }
  }

  // The list sits behind the drawer: make it unreachable, and hand focus over and back. The
  // header stays live so the tabs and the Intercept controls work while a detail is open.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !showDrawer) return;
    list.inert = true;
    backRef.current?.focus();
    return () => {
      list.inert = false;
      list.querySelector<HTMLElement>('[role="rowgroup"]')?.focus();
    };
  }, [showDrawer]);
  const id = selectedHistoryId.value;
  const loaded = loadedEntry.value;
  const detail = id !== null && loaded?.id === id ? loaded.entry : undefined;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== "r" || e.shiftKey || e.altKey || e.isComposing) {
        return;
      }
      const primary = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!primary) return;
      // Swallow Ctrl/Cmd+R in History even without a selection so it never reloads the UI page.
      e.preventDefault();
      if (e.repeat || !detail) return;
      if (isOverlayBlocked(document)) return;
      const target = e.target instanceof Element ? e.target : document.body;
      if (target.matches("input, textarea, select") || target.closest(".cm-panels, .cm-search")) {
        return;
      }
      const act = actionRegistry.getAction(SEND_TO_REPEATER_ACTION_ID);
      if (!act) return;
      const detailCtx: HistoryDetailActionCtx = {
        surface: "history-detail",
        entry: detail,
        entries: historySummaries(history.value),
        fetchEntry,
        selectHistoryEntry: selectHistoryEntryFromAction,
        openTab: openPluginTab,
      };
      if (act.enabled(detailCtx).ok) void act.run(detailCtx);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [detail]);

  const summary = id === null ? undefined : byId.get(id);
  // Fetch on selection and whenever the summary changes (e.g. the response arrived).
  useEffect(() => {
    if (id === null) return;
    if (summary) send({ type: "getEntry", id });
    // Only a synced store can say an id is gone; after a reconnect it is empty until the snapshot.
    else if (synced.value) selectedHistoryId.value = null;
  }, [id, summary, synced.value]);
  hiddenRef.current = hidden;
  const revealIndex = useMemo(() => (id === null ? undefined : ids.indexOf(id)), [id, ids]);

  const menuRowId = rowMenu.menu?.data;
  const menuSummary = menuRowId !== undefined ? byId.get(menuRowId) : undefined;
  const menuEntry =
    menuRowId !== undefined && loaded?.id === menuRowId && loaded.entry ? loaded.entry : undefined;
  const menuCtx: HistoryRowActionCtx | null = menuSummary
    ? {
        surface: "history-row",
        summary: menuSummary,
        ...(menuEntry !== undefined ? { entry: menuEntry } : {}),
        entries: historySummaries(history.value),
        fetchEntry,
        selectHistoryEntry: selectHistoryEntryFromAction,
        openTab: openPluginTab,
        ...rowCopy.callbacks,
      }
    : null;

  return (
    <div class="history" ref={rootRef}>
      <div
        class={showTabColumn.value ? "history-list show-tab" : "history-list"}
        ref={listRef}
        onKeyDown={(e) => {
          // "/" jumps to the filter, like most log viewers.
          if (e.key !== "/" || e.target instanceof HTMLInputElement) return;
          e.preventDefault();
          listRef.current?.querySelector<HTMLInputElement>('[data-testid="filter-input"]')?.focus();
        }}
      >
        <FilterBar />
        <div class="history-toolbar">
          <span data-testid="filter-count" role="status" aria-live="polite">
            showing {ids.length} of {total}
          </span>
          <label
            class="toolbar-toggle"
            title={tabColumnFits ? undefined : "The pane is too narrow for the Tab column"}
          >
            <input
              type="checkbox"
              data-testid="tab-column-toggle"
              checked={showTabColumn.value}
              disabled={!tabColumnFits}
              onChange={(e) => void setTabColumn(e.currentTarget.checked)}
            />
            Tab column
          </label>
          <button type="button" onClick={clearHistory}>
            Clear
          </button>
        </div>
        <div
          class="history-grid"
          role="grid"
          aria-label="HTTP history"
          aria-rowcount={ids.length + 1}
        >
          <HistoryHeader />
          {ids.length === 0 ? (
            <div class="detail-empty">
              {total === 0
                ? "History is empty. Attach to a tab to capture requests."
                : "No requests match the filter."}
            </div>
          ) : (
            <VirtualTable
              total={ids.length}
              revealIndex={revealIndex}
              onKeyDown={onKeyDown}
              renderRow={(i, top) => {
                const rowId = ids[i] as number;
                const entry = byId.get(rowId);
                return entry ? (
                  <HistoryRow
                    key={rowId}
                    index={i}
                    entry={entry}
                    top={top}
                    selected={rowId === id}
                    onSelect={() => {
                      select(rowId);
                      dispatch({ type: "select", narrow });
                    }}
                    onContextMenu={(e) => {
                      const rowEl = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
                      const origin = rowEl?.querySelector<HTMLElement>("[tabindex]") ?? rowEl;
                      rowMenu.handleContextMenu(rowId, e, { origin, allowSelection: true });
                    }}
                    onKeyDown={(e) => rowMenu.handleKeyDown(rowId, e, { allowSelection: true })}
                  />
                ) : null;
              }}
            />
          )}
        </div>
      </div>
      {narrow ? (
        showDrawer && (
          <div
            class="drawer"
            data-testid="detail-drawer"
            role="dialog"
            aria-label="Request detail"
            tabIndex={-1}
            onKeyDown={(e) => e.key === "Escape" && closeDrawer()}
          >
            <div class="drawer-bar">
              <button ref={backRef} type="button" data-testid="drawer-back" onClick={closeDrawer}>
                ← Back
              </button>
              <span class="q-url">{summary?.url}</span>
            </div>
            <DetailPane entry={detail} />
          </div>
        )
      ) : (
        <DetailPane entry={id === null || hidden ? undefined : detail} hiddenByFilter={hidden} />
      )}
      {rowMenu.menu && menuCtx && (
        <ActionMenu
          surface="history-row"
          ctx={menuCtx}
          anchor={rowMenu.menu.anchor}
          ariaLabel="History entry actions"
          testId="history-context-menu"
          itemTestIds={{ [SEND_TO_REPEATER_ACTION_ID]: "history-context-repeater" }}
          onClose={rowMenu.close}
          onRestoreFocus={() => {
            if (rowMenu.menu) restoreRowFocus(rowMenu.menu.data, rowMenu.menu.origin);
          }}
        />
      )}
      {rowCopy.modals}
      {bundleDialogFor.value !== null && (
        <BundleDialog
          selectedId={bundleDialogFor.value}
          onClose={() => {
            bundleDialogFor.value = null;
          }}
        />
      )}
    </div>
  );
}
