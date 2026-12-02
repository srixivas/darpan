import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  applyHttpParamEdits,
  DEFAULT_PARAM_ADAPTERS,
  parseHttpParams,
  rawSpanToLfSpan,
  type ParamAdapter,
  type ParamEditOp,
  type ParamEncoding,
  type ParamLocation,
  type ParamMessageKind,
  type ParamRow,
  type ParamValueType,
} from "../../shared/params";
import { copyText } from "./clipboard";
import { ParamAddForm } from "./ParamAddForm";
import { ParamRowView } from "./ParamRowView";
import { ParamToolbar } from "./ParamToolbar";
import {
  availableAddLocations,
  buildReorderIds,
  buildRowEditOp,
  clearLocationEntriesFromMap,
  computeReorderCapabilities,
  dedupeExtraTabs,
  filterAndSortParamRows,
  findSwappedIds,
  inferParamEncoding,
  needsStickyNumberDraft,
  remapMapOnRemove,
  remapMapOnSwap,
  remapSetOnRemove,
  remapSetOnSwap,
  type ParamsSortMode,
  type RowDraft,
} from "./params-helpers";

type Props = {
  raw: string;
  kind: ParamMessageKind;
  editable: boolean;
  onChange?: (nextRaw: string) => void;
  onSelectSpan?: (span: { start: number; end: number }) => void;
  adapters?: readonly ParamAdapter[];
};

const normalizeEol = (s: string): string => s.replace(/\r\n/g, "\n");

export function ParamsPanel({ raw, kind, editable, onChange, onSelectSpan, adapters }: Props) {
  const activeAdapters = adapters ?? DEFAULT_PARAM_ADAPTERS;
  const parsed = useMemo(
    () => parseHttpParams({ raw, kind }, activeAdapters),
    [raw, kind, activeAdapters],
  );
  const extraTabs = useMemo(() => dedupeExtraTabs(parsed.extraTabs), [parsed.extraTabs]);
  const addLocations = useMemo(
    () => availableAddLocations(kind, activeAdapters, raw),
    [kind, activeAdapters, raw],
  );

  const [activeTabId, setActiveTabId] = useState<string>("all");
  const [filterText, setFilterText] = useState("");
  const [sortMode, setSortMode] = useState<ParamsSortMode>("order");
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [rowDrafts, setRowDrafts] = useState<ReadonlyMap<string, RowDraft>>(() => new Map());
  const [rowEncodings, setRowEncodings] = useState<ReadonlyMap<string, ParamEncoding>>(
    () => new Map(),
  );
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const lastEmittedRaw = useRef<string>(raw);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    if (normalizeEol(raw) === normalizeEol(lastEmittedRaw.current)) return;
    lastEmittedRaw.current = raw;
    setRowDrafts(new Map());
    setRowEncodings(new Map());
    setRowErrors(new Map());
    setAddError(null);
  }, [raw]);

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const selectedExtraTab = extraTabs.find((t) => t.id === activeTabId) ?? null;
  const visibleRows = useMemo(
    () =>
      filterAndSortParamRows(parsed.rows, {
        activeLocation: selectedExtraTab?.location ?? null,
        filterText,
        sortMode,
      }),
    [parsed.rows, selectedExtraTab, filterText, sortMode],
  );

  const canReorderAll = editable && sortMode === "order" && filterText.trim() === "";
  const reorderCaps = useMemo(
    () => computeReorderCapabilities(parsed.rows, canReorderAll),
    [parsed.rows, canReorderAll],
  );

  function applyOps(ops: ParamEditOp[]): { ok: true } | { ok: false; error: string } {
    const res = applyHttpParamEdits(raw, ops, activeAdapters, { kind });
    if (!res.ok) {
      return { ok: false, error: res.errors.join("; ") || "Failed to apply parameter edit" };
    }
    lastEmittedRaw.current = res.raw;
    onChange?.(res.raw);
    return { ok: true };
  }

  function handleDraftChange(rowId: string, patch: RowDraft): void {
    setRowDrafts((prev) => new Map(prev).set(rowId, { ...prev.get(rowId), ...patch }));
  }

  function handleRowEdit(row: ParamRow, next: RowDraft, keepDraftWhileFocused: boolean): void {
    if ((row.location === "query" || row.location === "form") && next.encoding !== undefined) {
      const enc = next.encoding;
      setRowEncodings((prev) => new Map(prev).set(row.id, enc));
    }

    const res = applyOps([buildRowEditOp(row, next)]);
    if (!res.ok) {
      setRowErrors((prev) => new Map(prev).set(row.id, res.error));
      setRowDrafts((prev) => new Map(prev).set(row.id, { ...prev.get(row.id), ...next }));
      return;
    }

    setRowErrors((prev) => {
      if (!prev.has(row.id)) return prev;
      const copy = new Map(prev);
      copy.delete(row.id);
      return copy;
    });

    const sticky = needsStickyNumberDraft(row, next, keepDraftWhileFocused);
    setRowDrafts((prev) => {
      if (!prev.has(row.id) && !sticky) return prev;
      const copy = new Map(prev);
      if (sticky) copy.set(row.id, next);
      else copy.delete(row.id);
      return copy;
    });
  }

  function handleRowBlur(rowId: string): void {
    if (rowErrors.has(rowId)) return;
    setRowDrafts((prev) => {
      if (!prev.has(rowId)) return prev;
      const copy = new Map(prev);
      copy.delete(rowId);
      return copy;
    });
  }

  function dismissRowError(rowId: string): void {
    setRowErrors((prev) => {
      if (!prev.has(rowId)) return prev;
      const copy = new Map(prev);
      copy.delete(rowId);
      return copy;
    });
    setRowDrafts((prev) => {
      if (!prev.has(rowId)) return prev;
      const copy = new Map(prev);
      copy.delete(rowId);
      return copy;
    });
  }

  function handleAdd(entry: {
    location: ParamLocation;
    name: string;
    value: string;
    encoding?: ParamEncoding;
    valueType?: ParamValueType;
  }): boolean {
    const op: ParamEditOp = {
      type: "add",
      location: entry.location,
      name: entry.name,
      value: entry.value,
      ...(entry.encoding !== undefined ? { encoding: entry.encoding } : {}),
      ...(entry.valueType !== undefined ? { valueType: entry.valueType } : {}),
    };
    const res = applyOps([op]);
    if (!res.ok) {
      setAddError(res.error);
      return false;
    }
    setAddError(null);
    return true;
  }

  function handleMove(row: ParamRow, delta: -1 | 1): void {
    const ids = buildReorderIds(parsed.rows, row.id, delta);
    if (!ids) return;
    const swapped = findSwappedIds(parsed.rows, row.id, delta);
    const res = applyOps([{ type: "reorder", location: row.location, ids }]);
    if (!res.ok) {
      setRowErrors((prev) => new Map(prev).set(row.id, res.error));
      return;
    }
    if (swapped) {
      const [idA, idB] = swapped;
      setRowEncodings((prev) => remapMapOnSwap(prev, idA, idB));
      setExpandedIds((prev) => remapSetOnSwap(prev, idA, idB));
    }
    setRowDrafts((prev) => clearLocationEntriesFromMap(prev, row.location));
    setRowErrors((prev) => clearLocationEntriesFromMap(prev, row.location));
  }

  function handleRemove(row: ParamRow): void {
    const res = applyOps([{ type: "remove", id: row.id }]);
    if (!res.ok) {
      setRowErrors((prev) => new Map(prev).set(row.id, res.error));
      return;
    }
    setRowEncodings((prev) => remapMapOnRemove(prev, row.id, row.location));
    setExpandedIds((prev) => remapSetOnRemove(prev, row.id, row.location));
    setRowDrafts((prev) => clearLocationEntriesFromMap(prev, row.location));
    setRowErrors((prev) => clearLocationEntriesFromMap(prev, row.location));
  }

  async function handleCopy(text: string, label: string): Promise<void> {
    const ok = await copyText(text);
    setCopyNotice(ok ? `Copied ${label}` : `Copy ${label} failed`);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyNotice(null), 1500);
  }

  function toggleExpanded(id: string): void {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <div class="params-panel" data-testid="params-panel">
      <ParamToolbar
        totalRows={parsed.rows.length}
        extraTabs={extraTabs}
        selectedTabId={selectedExtraTab?.id ?? null}
        onSelectTab={setActiveTabId}
        filterText={filterText}
        onFilterChange={setFilterText}
        sortMode={sortMode}
        onSortChange={setSortMode}
        canAdd={editable && addLocations.length > 0}
        addOpen={addOpen}
        onToggleAdd={() => setAddOpen((v) => !v)}
        copyNotice={copyNotice}
      />

      {addOpen && editable && addLocations.length > 0 && (
        <ParamAddForm
          locations={addLocations}
          onAdd={handleAdd}
          onCancel={() => setAddOpen(false)}
        />
      )}

      {parsed.truncated && (
        <div class="params-banner" data-testid="params-truncated" role="status">
          {parsed.totalCount !== undefined
            ? `Showing first ${parsed.rows.length} of ${parsed.totalCount} parameters.`
            : `Showing first ${parsed.rows.length} parameters (truncated).`}
        </div>
      )}

      {parsed.errors.length > 0 && (
        <div class="params-parse-error" data-testid="params-parse-error" role="status">
          {parsed.errors.join("; ")}
        </div>
      )}

      {addError !== null && (
        <div class="params-error" data-testid="params-error" role="alert">
          <span>{addError}</span>
          <button
            type="button"
            class="params-error-dismiss"
            aria-label="Dismiss error"
            onClick={() => setAddError(null)}
          >
            ×
          </button>
        </div>
      )}

      {Array.from(rowErrors.entries()).map(([rowId, err]) => (
        <div key={rowId} class="params-error" data-testid="params-error" role="alert">
          <span>{err}</span>
          <button
            type="button"
            class="params-error-dismiss"
            aria-label="Dismiss error"
            onClick={() => dismissRowError(rowId)}
          >
            ×
          </button>
        </div>
      ))}

      <div class="params-table-wrap">
        {visibleRows.length === 0 ? (
          <div class="params-empty" data-testid="params-empty">
            {parsed.rows.length === 0 ? "No parameters found." : "No parameters match filter."}
          </div>
        ) : (
          <table class="params-table" data-testid="params-table">
            <thead>
              <tr>
                <th class="params-col-idx">#</th>
                <th class="params-col-loc">Location</th>
                <th class="params-col-name">Name</th>
                <th class="params-col-val">Value (decoded)</th>
                <th class="params-col-raw">Raw (encoded)</th>
                <th class="params-col-type">Type</th>
                <th class="params-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(({ row, index }) => {
                const caps = reorderCaps.get(row.id);
                return (
                  <ParamRowView
                    key={row.id}
                    row={row}
                    index={index}
                    editable={editable}
                    draft={rowDrafts.get(row.id)}
                    encoding={rowEncodings.get(row.id) ?? inferParamEncoding(row)}
                    canMoveUp={caps?.canUp ?? false}
                    canMoveDown={caps?.canDown ?? false}
                    expanded={expandedIds.has(row.id)}
                    hasSpanAction={onSelectSpan !== undefined}
                    onToggleExpand={() => toggleExpanded(row.id)}
                    onRowClick={() => {
                      if (row.span && onSelectSpan) onSelectSpan(rawSpanToLfSpan(raw, row.span));
                    }}
                    onDraftChange={(patch) => handleDraftChange(row.id, patch)}
                    onEdit={(next, keep) => handleRowEdit(row, next, keep)}
                    onBlurInput={() => handleRowBlur(row.id)}
                    onRemove={() => handleRemove(row)}
                    onMove={(delta) => handleMove(row, delta)}
                    onCopy={(text, label) => {
                      void handleCopy(text, label);
                    }}
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
