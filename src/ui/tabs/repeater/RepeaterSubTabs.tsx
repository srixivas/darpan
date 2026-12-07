import { useEffect, useRef, useState } from "preact/hooks";
import type { RepeaterTabActionCtx } from "../../actions";
import { ActionMenu } from "../../components/ActionMenu";
import { useContextMenu } from "../../components/use-context-menu";
import { online } from "../../state/bg-client";
import {
  activeRepeaterTabId,
  closeTab,
  newTab,
  renameTab,
  repeaterPendingIds,
  repeaterTabs,
  selectTab,
  type RepeaterTab,
} from "../../state/repeater-store";

type RestoreTarget = { id: string; kind: "tab" | "rename" };

export function RepeaterSubTabs() {
  const tabs = repeaterTabs.value;
  const activeId = activeRepeaterTabId.value;
  const effectiveActiveId = tabs.some((t) => t.id === activeId) ? activeId : (tabs[0]?.id ?? null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const tabMenu = useContextMenu<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const renameRefs = useRef(new Map<string, HTMLButtonElement>());
  const restoreTargetRef = useRef<RestoreTarget | null>(null);
  const pendingRestoreRef = useRef<RestoreTarget | null>(null);
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    if (editingId !== null) {
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    const restore = pendingRestoreRef.current;
    if (restore) {
      pendingRestoreRef.current = null;
      const target =
        restore.kind === "rename"
          ? renameRefs.current.get(restore.id)
          : tabRefs.current.get(restore.id);
      (target ?? tabRefs.current.get(restore.id))?.focus();
    }
  }, [editingId]);

  function startRename(tab: RepeaterTab, kind: "tab" | "rename"): void {
    skipBlurCommitRef.current = false;
    restoreTargetRef.current = { id: tab.id, kind };
    setEditingId(tab.id);
    setDraftName(tab.name);
  }

  function commitRename(id: string, restoreFocus: boolean): void {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      return;
    }
    if (restoreFocus) pendingRestoreRef.current = restoreTargetRef.current;
    renameTab(id, draftName);
    setEditingId(null);
  }

  function cancelRename(): void {
    skipBlurCommitRef.current = true;
    pendingRestoreRef.current = restoreTargetRef.current;
    setEditingId(null);
  }

  function handleTabKeyDown(e: KeyboardEvent, index: number, tab: RepeaterTab): void {
    if (
      tabMenu.handleKeyDown(tab.id, e, {
        origin: tabRefs.current.get(tab.id) ?? null,
        allowSelection: true,
      })
    ) {
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    if (tabs.length === 0) return;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    e.preventDefault();
    selectTab(nextTab.id);
    tabRefs.current.get(nextTab.id)?.focus();
  }

  return (
    <div class="rep-subtabs">
      <div
        role="tablist"
        aria-label="Repeater tabs"
        style={
          tabs.length > 0
            ? { display: "flex", alignItems: "center", gap: "4px" }
            : { display: "none" }
        }
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const focusable = tab.id === effectiveActiveId;
          if (editingId === tab.id) {
            return (
              <div key={tab.id} class={active ? "rep-subtab active" : "rep-subtab"}>
                <span class="rep-tab-num">{index + 1}</span>
                <input
                  ref={inputRef}
                  type="text"
                  class="rep-rename-input"
                  data-testid="repeater-rename-input"
                  aria-label="Tab name"
                  value={draftName}
                  onInput={(e) => setDraftName(e.currentTarget.value)}
                  onBlur={() => commitRename(tab.id, false)}
                  onKeyDown={(e) => {
                    if (e.isComposing) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitRename(tab.id, true);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      cancelRename();
                    }
                  }}
                />
              </div>
            );
          }

          return (
            <div
              key={tab.id}
              class={active ? "rep-subtab active" : "rep-subtab"}
              data-testid="repeater-subtab"
              data-tab-id={tab.id}
              onContextMenu={(e) =>
                tabMenu.handleContextMenu(tab.id, e, {
                  origin: tabRefs.current.get(tab.id) ?? null,
                  allowSelection: true,
                })
              }
            >
              <button
                ref={(el) => {
                  if (el) tabRefs.current.set(tab.id, el);
                  else tabRefs.current.delete(tab.id);
                }}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={focusable ? 0 : -1}
                class="rep-subtab-btn"
                onClick={() => selectTab(tab.id)}
                onDblClick={() => startRename(tab, "tab")}
                onKeyDown={(e) => handleTabKeyDown(e, index, tab)}
              >
                <span class="rep-tab-num">{index + 1}</span>
                <span class="rep-tab-name" title={tab.name}>
                  {tab.name}
                </span>
              </button>
              <button
                ref={(el) => {
                  if (el) renameRefs.current.set(tab.id, el);
                  else renameRefs.current.delete(tab.id);
                }}
                type="button"
                class="rep-subtab-action"
                data-testid="repeater-rename-tab"
                aria-label={`Rename ${tab.name}`}
                title="Rename tab"
                onClick={() => startRename(tab, "rename")}
              >
                ✎
              </button>
              <button
                type="button"
                class="rep-subtab-action"
                data-testid="repeater-close-tab"
                aria-label={`Close ${tab.name}`}
                title="Close tab"
                onClick={() => closeTab(tab.id)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        class="rep-new-tab"
        data-testid="repeater-new-tab"
        onClick={() => newTab()}
      >
        + New Tab
      </button>
      {tabMenu.menu &&
        (() => {
          const menuTab = tabs.find((t) => t.id === tabMenu.menu?.data);
          if (!menuTab) return null;
          const tabCtx: RepeaterTabActionCtx = {
            surface: "repeater-tab",
            tab: menuTab,
            online: online.value,
            sending: repeaterPendingIds.value.has(menuTab.id),
            onRename: (t) => startRename(t, "tab"),
          };
          return (
            <ActionMenu
              surface="repeater-tab"
              ctx={tabCtx}
              anchor={tabMenu.menu.anchor}
              ariaLabel="Repeater tab actions"
              testId="repeater-tab-context-menu"
              returnFocusTo={tabMenu.menu.origin}
              onClose={tabMenu.close}
            />
          );
        })()}
    </div>
  );
}
