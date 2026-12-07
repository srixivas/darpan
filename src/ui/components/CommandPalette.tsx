import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { actionRegistry, resolveActionVariant, type ActionRegistry } from "../actions";
import { recordUiPluginError } from "../plugins";
import type { Section } from "../state/nav";
import { closeCommandPalette, paletteOpen } from "../state/overlay-state";
import {
  filterAndGroupPaletteItems,
  flattenPaletteGroups,
  initialPaletteIndex,
  movePaletteIndex,
  type PaletteItem,
} from "./command-palette-search";
import { trapDialogTab } from "./focus-trap";
import { collectPaletteItems } from "./palette-context";
import { useCopyActions } from "./use-copy-actions";

const OPTION_ID_PREFIX = "palette-opt-";

/**
 * Keyboard-first Command Palette (`Mod+K` or header button).
 * Collects core and plugin-registered actions for the active tab, grouped by
 * `Send -> Copy -> Inspect -> Edit -> Danger`, with shortcut hints and disabled reasons.
 */
export function CommandPalette({
  activeSection,
  hostSurface,
  registry = actionRegistry,
}: {
  readonly activeSection: Section;
  readonly hostSurface: Surface;
  readonly registry?: ActionRegistry;
}) {
  const open = paletteOpen.value;
  const copy = useCopyActions("command-palette");
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const rawItems = open
    ? collectPaletteItems(activeSection, hostSurface, copy.callbacks, registry)
    : [];
  const groups = useMemo(() => filterAndGroupPaletteItems(rawItems, query), [rawItems, query]);
  const flatItems = useMemo(() => flattenPaletteGroups(groups), [groups]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(initialPaletteIndex(flatItems));
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setSelectedIndex(initialPaletteIndex(flatItems));
  }, [open, query, flatItems.length]);

  useLayoutEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette(true);
        return;
      }
      trapDialogTab(dialogRef.current, e);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const activeItem = flatItems[selectedIndex];
    if (!activeItem) return;
    const el = listRef.current?.querySelector<HTMLElement>(
      `#${CSS.escape(`${OPTION_ID_PREFIX}${activeItem.id}`)}`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex, flatItems]);

  function executeItem(item: PaletteItem): void {
    if (!item.action.status.ok) return;
    closeCommandPalette(false);
    void Promise.resolve(item.action.run(item.ctx)).catch((err: unknown) => {
      if (item.action.pluginId) {
        recordUiPluginError(item.action.pluginId, err);
      }
    });
  }

  function onInputKeyDown(e: KeyboardEvent): void {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((cur) => movePaletteIndex(flatItems, cur, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((cur) => movePaletteIndex(flatItems, cur, -1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSelectedIndex(movePaletteIndex(flatItems, selectedIndex, "home"));
    } else if (e.key === "End") {
      e.preventDefault();
      setSelectedIndex(movePaletteIndex(flatItems, selectedIndex, "end"));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = flatItems[selectedIndex];
      if (item && item.action.status.ok) {
        executeItem(item);
      }
    }
  }

  const activeItem = flatItems[selectedIndex];
  let flatIdx = 0;

  return (
    <>
      {open && (
        <div
          class="modal-backdrop palette-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCommandPalette(true);
          }}
        >
          <div
            ref={dialogRef}
            class="modal command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            data-testid="command-palette"
            tabIndex={-1}
          >
            <div class="palette-search-row">
              <input
                ref={inputRef}
                type="text"
                class="palette-input"
                role="combobox"
                aria-expanded="true"
                aria-controls="command-palette-list"
                aria-activedescendant={
                  activeItem ? `${OPTION_ID_PREFIX}${activeItem.id}` : undefined
                }
                aria-label="Search commands"
                placeholder={`Type a command (${activeSection})…`}
                value={query}
                data-testid="command-palette-input"
                onInput={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={onInputKeyDown}
              />
              <button
                type="button"
                class="ghost palette-close"
                data-testid="command-palette-close"
                onClick={() => closeCommandPalette(true)}
              >
                Esc
              </button>
            </div>
            <div
              ref={listRef}
              id="command-palette-list"
              class="palette-list"
              role="listbox"
              aria-label="Commands"
              data-testid="command-palette-list"
            >
              {groups.length === 0 ? (
                <div class="palette-empty" data-testid="command-palette-empty">
                  No matching commands
                </div>
              ) : (
                groups.map((group) => (
                  <div
                    key={group.group}
                    class="palette-group"
                    role="group"
                    aria-label={group.group}
                  >
                    <div class="palette-group-label">{group.group}</div>
                    {group.items.map((item) => {
                      const idx = flatIdx++;
                      const selected = idx === selectedIndex;
                      const disabled = !item.action.status.ok;
                      const variant = resolveActionVariant(item.action);
                      const isDanger = variant === "danger";
                      return (
                        <button
                          key={item.id}
                          id={`${OPTION_ID_PREFIX}${item.id}`}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          aria-disabled={disabled ? "true" : undefined}
                          tabIndex={-1}
                          class={
                            `palette-item` +
                            (selected ? " is-selected" : "") +
                            (disabled ? " is-disabled" : "") +
                            (isDanger ? " is-danger" : "")
                          }
                          data-testid={`palette-item-${item.id}`}
                          data-disabled={disabled ? "true" : undefined}
                          onMouseEnter={() => setSelectedIndex(idx)}
                          onClick={() => executeItem(item)}
                        >
                          <span class="palette-item-main">
                            {item.action.icon && (
                              <span class="palette-item-icon" aria-hidden="true">
                                {item.action.icon}
                              </span>
                            )}
                            <span class="palette-item-label">{item.action.resolvedLabel}</span>
                          </span>
                          <span class="palette-item-meta">
                            {!item.action.status.ok && (
                              <span
                                class="palette-item-reason"
                                data-testid={`palette-reason-${item.id}`}
                              >
                                {item.action.status.reason}
                              </span>
                            )}
                            {item.shortcutLabel && (
                              <kbd class="palette-item-kbd">{item.shortcutLabel}</kbd>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {copy.modals}
    </>
  );
}
