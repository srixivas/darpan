import type { ParamTabHint } from "../../shared/params";
import type { ParamsSortMode } from "./params-helpers";

type Props = {
  totalRows: number;
  extraTabs: readonly ParamTabHint[];
  selectedTabId: string | null;
  onSelectTab: (id: string) => void;
  filterText: string;
  onFilterChange: (text: string) => void;
  sortMode: ParamsSortMode;
  onSortChange: (mode: ParamsSortMode) => void;
  canAdd: boolean;
  addOpen: boolean;
  onToggleAdd: () => void;
  copyNotice: string | null;
};

export function ParamToolbar({
  totalRows,
  extraTabs,
  selectedTabId,
  onSelectTab,
  filterText,
  onFilterChange,
  sortMode,
  onSortChange,
  canAdd,
  addOpen,
  onToggleAdd,
  copyNotice,
}: Props) {
  return (
    <>
      <div class="params-subtabs" role="tablist" aria-label="Parameter groups">
        <button
          type="button"
          role="tab"
          class={selectedTabId === null ? "toggle on" : "toggle"}
          aria-selected={selectedTabId === null}
          data-testid="params-tab-all"
          onClick={() => onSelectTab("all")}
        >
          All ({totalRows})
        </button>
        {extraTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            class={selectedTabId === t.id ? "toggle on" : "toggle"}
            aria-selected={selectedTabId === t.id}
            data-testid={`params-tab-${t.id}`}
            onClick={() => onSelectTab(t.id)}
          >
            {t.label}
            {t.count !== undefined ? ` (${t.count})` : ""}
          </button>
        ))}
      </div>

      <div class="params-toolbar">
        <input
          type="search"
          class="params-filter"
          data-testid="params-filter"
          aria-label="Filter parameters"
          placeholder="Filter params…"
          value={filterText}
          onInput={(e) => onFilterChange(e.currentTarget.value)}
        />
        <select
          class="params-sort"
          data-testid="params-sort"
          aria-label="Sort parameters"
          value={sortMode}
          onChange={(e) => onSortChange(e.currentTarget.value as ParamsSortMode)}
        >
          <option value="order">Order</option>
          <option value="location">Location</option>
          <option value="name">Name</option>
        </select>
        {canAdd && (
          <button
            type="button"
            data-testid="params-add-toggle"
            aria-expanded={addOpen}
            onClick={onToggleAdd}
          >
            + Add param
          </button>
        )}
        {copyNotice && (
          <span class="params-copy-status" role="status" data-testid="params-copy-status">
            {copyNotice}
          </span>
        )}
      </div>
    </>
  );
}
