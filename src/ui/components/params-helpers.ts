import { getHeader } from "../../shared/http/raw";
import {
  parseHeaderParams,
  parseJsonPath,
  sliceRawHttp,
  type ParamAdapter,
  type ParamEditOp,
  type ParamEncoding,
  type ParamFileMeta,
  type ParamLocation,
  type ParamMessageKind,
  type ParamRow,
  type ParamTabHint,
  type ParamValueType,
} from "../../shared/params";

export type RowDraft = {
  name?: string;
  value?: string;
  valueType?: ParamValueType;
  encoding?: ParamEncoding;
};

export type ParamsSortMode = "order" | "location" | "name";

export type IndexedParamRow = {
  row: ParamRow;
  index: number;
};

export type AddLocationOption = {
  location: ParamLocation;
  label: string;
};

/** Infers `+` (form) vs `%20` (percent) encoding from rawValue or location defaults. */
export function inferParamEncoding(row: ParamRow): ParamEncoding {
  if (row.rawValue !== undefined) {
    const hasPlus = row.rawValue.includes("+");
    const hasPct20 = row.rawValue.includes("%20");
    if (hasPlus && !hasPct20) return "form";
    if (hasPct20 && !hasPlus) return "percent";
  }
  return row.location === "form" ? "form" : "percent";
}

function rowMatchesFilter(row: ParamRow, needle: string): boolean {
  if (needle === "") return true;
  if (row.location.toLowerCase().includes(needle)) return true;
  if (row.name.toLowerCase().includes(needle)) return true;
  if (row.value.toLowerCase().includes(needle)) return true;
  if (row.rawValue && row.rawValue.toLowerCase().includes(needle)) return true;
  if (row.type.toLowerCase().includes(needle)) return true;
  if (row.badges.some((b) => b.toLowerCase().includes(needle))) return true;
  if (row.fileMeta?.filename && row.fileMeta.filename.toLowerCase().includes(needle)) return true;
  if (row.fileMeta?.contentType && row.fileMeta.contentType.toLowerCase().includes(needle)) {
    return true;
  }
  return false;
}

/** Filters parameter rows by active sub-tab and query text, then sorts stably. */
export function filterAndSortParamRows(
  rows: readonly ParamRow[],
  opts: {
    activeLocation?: string | null;
    filterText: string;
    sortMode: ParamsSortMode;
  },
): IndexedParamRow[] {
  const needle = opts.filterText.trim().toLowerCase();
  const filtered: IndexedParamRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    if (opts.activeLocation && row.location !== opts.activeLocation) continue;
    if (!rowMatchesFilter(row, needle)) continue;
    filtered.push({ row, index: i });
  }

  if (opts.sortMode === "order") return filtered;

  return [...filtered].sort((a, b) => {
    if (opts.sortMode === "location") {
      const locCmp = a.row.location.localeCompare(b.row.location);
      return locCmp !== 0 ? locCmp : a.index - b.index;
    }
    const nameCmp = a.row.name.localeCompare(b.row.name, undefined, { sensitivity: "base" });
    return nameCmp !== 0 ? nameCmp : a.index - b.index;
  });
}

function jsonParentKey(name: string): string {
  const path = parseJsonPath(name);
  return path ? JSON.stringify(path.slice(0, -1)) : "";
}

/** Precomputes move-up / move-down availability for every row in O(N). */
export function computeReorderCapabilities(
  rows: readonly ParamRow[],
  canReorderAll: boolean,
): Map<string, { canUp: boolean; canDown: boolean }> {
  const caps = new Map<string, { canUp: boolean; canDown: boolean }>();
  if (!canReorderAll) return caps;

  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const key = r.location === "json" ? `json:${jsonParentKey(r.name)}` : r.location;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(r.id);
  }

  for (const ids of groups.values()) {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (id) caps.set(id, { canUp: i > 0, canDown: i < ids.length - 1 });
    }
  }
  return caps;
}

/** Computes a reordered ID list within `row.location` by swapping with an adjacent sibling. */
export function buildReorderIds(
  rows: readonly ParamRow[],
  id: string,
  delta: -1 | 1,
): string[] | null {
  const target = rows.find((r) => r.id === id);
  if (!target) return null;

  const sameLocation = rows.filter((r) => r.location === target.location);
  const siblings =
    target.location === "json"
      ? sameLocation.filter((r) => jsonParentKey(r.name) === jsonParentKey(target.name))
      : sameLocation;

  const sibIdx = siblings.findIndex((r) => r.id === id);
  const swapIdx = sibIdx + delta;
  const swapTarget = swapIdx >= 0 && swapIdx < siblings.length ? siblings[swapIdx] : undefined;
  if (sibIdx < 0 || !swapTarget) return null;

  const ids = sameLocation.map((r) => r.id);
  const posA = ids.indexOf(id);
  const posB = ids.indexOf(swapTarget.id);
  if (posA < 0 || posB < 0) return null;
  ids[posA] = swapTarget.id;
  ids[posB] = id;
  return ids;
}

/** Finds the two row IDs swapped by a reorder operation. */
export function findSwappedIds(
  rows: readonly ParamRow[],
  id: string,
  delta: -1 | 1,
): [string, string] | null {
  const target = rows.find((r) => r.id === id);
  if (!target) return null;
  const siblings = rows.filter(
    (r) =>
      r.location === target.location &&
      (target.location !== "json" || jsonParentKey(r.name) === jsonParentKey(target.name)),
  );
  const sibIdx = siblings.findIndex((r) => r.id === id);
  const swapTarget = siblings[sibIdx + delta];
  return sibIdx >= 0 && swapTarget ? [id, swapTarget.id] : null;
}

export function remapMapOnSwap<T>(
  prev: ReadonlyMap<string, T>,
  idA: string,
  idB: string,
): Map<string, T> {
  const next = new Map(prev);
  const valA = prev.get(idA);
  const valB = prev.get(idB);
  if (valB !== undefined) next.set(idA, valB);
  else next.delete(idA);
  if (valA !== undefined) next.set(idB, valA);
  else next.delete(idB);
  return next;
}

export function remapSetOnSwap(prev: ReadonlySet<string>, idA: string, idB: string): Set<string> {
  const next = new Set(prev);
  const hasA = prev.has(idA);
  const hasB = prev.has(idB);
  if (hasB) next.add(idA);
  else next.delete(idA);
  if (hasA) next.add(idB);
  else next.delete(idB);
  return next;
}

function parseLocationIndex(id: string, location: ParamLocation): number | null {
  const prefix = `${location}:`;
  if (!id.startsWith(prefix)) return null;
  const idx = Number(id.slice(prefix.length));
  return Number.isInteger(idx) && idx >= 0 ? idx : null;
}

export function remapMapOnRemove<T>(
  prev: ReadonlyMap<string, T>,
  removedId: string,
  location: ParamLocation,
): Map<string, T> {
  const removedIdx = parseLocationIndex(removedId, location);
  const next = new Map<string, T>();
  for (const [k, v] of prev) {
    if (k === removedId) continue;
    const idx = removedIdx !== null ? parseLocationIndex(k, location) : null;
    next.set(
      idx !== null && removedIdx !== null && idx > removedIdx ? `${location}:${idx - 1}` : k,
      v,
    );
  }
  return next;
}

export function remapSetOnRemove(
  prev: ReadonlySet<string>,
  removedId: string,
  location: ParamLocation,
): Set<string> {
  const removedIdx = parseLocationIndex(removedId, location);
  const next = new Set<string>();
  for (const k of prev) {
    if (k === removedId) continue;
    const idx = removedIdx !== null ? parseLocationIndex(k, location) : null;
    next.add(
      idx !== null && removedIdx !== null && idx > removedIdx ? `${location}:${idx - 1}` : k,
    );
  }
  return next;
}

export function clearLocationEntriesFromMap<T>(
  prev: ReadonlyMap<string, T>,
  location: ParamLocation,
): Map<string, T> {
  const prefix = `${location}:`;
  const next = new Map<string, T>();
  for (const [k, v] of prev) {
    if (!k.startsWith(prefix)) next.set(k, v);
  }
  return next;
}

/** Formats multipart file part metadata into a concise human-readable summary. */
export function formatFileMetaSummary(meta: ParamFileMeta): string {
  const parts: string[] = [];
  if (meta.filename) parts.push(meta.filename);
  parts.push(`${meta.bytes} bytes`);
  if (meta.contentType) parts.push(meta.contentType);
  return parts.join(", ");
}

/** Formats a single parameter row as tab-separated text for clipboard copying. */
export function formatParamRowForCopy(row: ParamRow): string {
  return `${row.location}\t${row.name}\t${row.value}`;
}

/** Deduplicates adapter-provided extra sub-tabs by id while preserving order. */
export function dedupeExtraTabs(tabs: readonly ParamTabHint[] | undefined): ParamTabHint[] {
  if (!tabs || tabs.length === 0) return [];
  const seen = new Set<string>();
  const out: ParamTabHint[] = [];
  for (const t of tabs) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

function isCompatibleBodyMediaType(location: ParamLocation, mediaType: string): boolean {
  if (mediaType === "") return true;
  if (location === "form") return mediaType === "application/x-www-form-urlencoded";
  if (location === "json") {
    return (
      mediaType === "application/json" || mediaType === "text/json" || mediaType.endsWith("+json")
    );
  }
  if (location === "multipart") return mediaType === "multipart/form-data";
  return true;
}

/** Lists editable parameter locations available for `+ Add param` given message kind & adapters. */
export function availableAddLocations(
  kind: ParamMessageKind,
  adapters: readonly ParamAdapter[],
  raw?: string,
): AddLocationOption[] {
  const mediaType =
    raw !== undefined
      ? parseHeaderParams(getHeader(sliceRawHttp(raw, { kind }).headers, "Content-Type")).mediaType
      : "";
  const seen = new Set<string>();
  const options: AddLocationOption[] = [];
  for (const adapter of adapters) {
    if (!adapter.applyEdits) continue;
    if (kind === "response" && !adapter.supportsResponse) continue;
    if (mediaType !== "" && !isCompatibleBodyMediaType(adapter.location, mediaType)) continue;
    if (seen.has(adapter.location)) continue;
    seen.add(adapter.location);
    options.push({ location: adapter.location, label: adapter.label });
  }
  return options;
}

export const MAX_DISPLAY_CHARS = 8192;
export const MAX_ARIA_LABEL_CHARS = 80;

/** Truncates long read-only parameter text for DOM rendering while keeping Copy intact. */
export function truncateDisplayText(text: string, max = MAX_DISPLAY_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}… (truncated)`;
}

/** Caps aria-label text length so screen readers do not read huge parameter values/names. */
export function truncateAriaLabel(text: string, max = MAX_ARIA_LABEL_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

const KNOWN_LOCATIONS = new Set(["query", "form", "json", "multipart"]);
const KNOWN_BADGES = new Set(["double-encoded", "jwt", "base64"]);

/** Maps any ParamLocation to a safe CSS class suffix. */
export function locationBadgeClass(location: string): string {
  return KNOWN_LOCATIONS.has(location) ? location : "other";
}

/** Maps any ParamBadge to a safe CSS class suffix. */
export function markerBadgeClass(badge: string): string {
  return KNOWN_BADGES.has(badge) ? badge : "custom";
}

/** Builds a ParamEditOp for an inline row draft, routing encoding or JSON type cleanly. */
export function buildRowEditOp(row: ParamRow, next: RowDraft): ParamEditOp {
  const op: ParamEditOp = {
    type: "edit",
    id: row.id,
    ...(next.name !== undefined ? { name: next.name } : {}),
    ...(next.value !== undefined ? { value: next.value } : {}),
  };
  if ((row.location === "query" || row.location === "form") && next.encoding !== undefined) {
    op.encoding = next.encoding;
  } else if (row.location === "json" && next.valueType !== undefined) {
    op.valueType = next.valueType;
  }
  return op;
}

/** Keeps raw text such as `"2.0"` while typing a JSON number so mid-keystroke values do not snap. */
export function needsStickyNumberDraft(
  row: ParamRow,
  next: RowDraft,
  keepWhileFocused: boolean,
): boolean {
  return (
    keepWhileFocused &&
    row.location === "json" &&
    next.valueType === "number" &&
    next.value !== undefined &&
    String(Number(next.value)) !== next.value
  );
}
