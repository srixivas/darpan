import { computed, effect, signal } from "@preact/signals";
import {
  compile,
  regexInput,
  regexSources,
  type FilterError,
  type Predicate,
} from "../../shared/filter/query";
import type { HistoryEntryDto, HistorySummaryDto } from "../../shared/dto";
import { matches as inScopeRule } from "../../shared/filter/scope";
import { history, loadedEntry } from "./bg-client";
import { onHistoryChange } from "./history-events";
import { intercept } from "./intercept-state";
import { openSection } from "./nav";
import { REGEX_BUDGET_MS, browserRegexRunner, type RegexRunner } from "./regex-runner";

/** What the user has typed in the History filter bar. */
export const filterInput = signal("");

/** Optional exact credential value filter ("Find requests using this token/cookie"). */
export const credentialValueFilter = signal<string | null>(null);

const MAX_SEARCHABLE_BODY_CHARS = 512 * 1024;

/** Most viewed entries kept for the credential-value filter; each can hold large bodies. */
export const ENTRY_DETAIL_CACHE_MAX = 50;

type CachedEntryDetail = {
  entry: HistoryEntryDto;
  /** Decoded on first use: only a credential-value filter ever reads them. */
  reqBodyText?: string | undefined;
  resBodyText?: string | undefined;
  decoded?: boolean;
};

function decoded(cached: CachedEntryDetail): { req: string | undefined; res: string | undefined } {
  if (!cached.decoded) {
    cached.reqBodyText = decodeBodyText(cached.entry.request.body?.base64);
    cached.resBodyText = decodeBodyText(cached.entry.response?.body?.base64);
    cached.decoded = true;
  }
  return { req: cached.reqBodyText, res: cached.resBodyText };
}

/** `cache` plus `entry`, newest last; the oldest go once past the bound. */
export function cacheEntry(
  cache: ReadonlyMap<number, CachedEntryDetail>,
  id: number,
  entry: HistoryEntryDto,
  max = ENTRY_DETAIL_CACHE_MAX,
): Map<number, CachedEntryDetail> {
  const next = new Map(cache);
  next.delete(id);
  next.set(id, { entry });
  while (next.size > max) next.delete(next.keys().next().value as number);
  return next;
}

const entryDetailCache = signal<ReadonlyMap<number, CachedEntryDetail>>(new Map());

function decodeBodyText(base64: string | undefined): string | undefined {
  if (!base64) return undefined;
  try {
    const bin = atob(base64);
    const len = Math.min(bin.length, MAX_SEARCHABLE_BODY_CHARS);
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

onHistoryChange((change) => {
  const cur = entryDetailCache.peek();
  if (cur.size === 0) return;
  if (change.kind === "reset") {
    entryDetailCache.value = new Map();
    return;
  }
  let changed = false;
  const next = new Map(cur);
  for (const id of change.evicted) {
    if (next.delete(id)) changed = true;
  }
  for (const u of change.upserts) {
    if (next.delete(u.id)) changed = true;
  }
  if (changed) entryDetailCache.value = next;
});

effect(() => {
  const { byId } = history.value;
  const cur = entryDetailCache.peek();
  if (cur.size === 0) return;
  if (byId.size === 0) {
    entryDetailCache.value = new Map();
    return;
  }
  let changed = false;
  const next = new Map(cur);
  for (const id of cur.keys()) {
    if (!byId.has(id)) {
      next.delete(id);
      changed = true;
    }
  }
  if (changed) entryDetailCache.value = next;
});

effect(() => {
  const loaded = loadedEntry.value;
  if (!loaded?.entry) return;
  entryDetailCache.value = cacheEntry(entryDetailCache.peek(), loaded.id, loaded.entry);
});

/** Filters History to entries using `value` and switches to the History tab. */
export function findCredentialInHistory(value: string): void {
  credentialValueFilter.value = value;
  openSection("History");
}

function urlContainsNeedle(url: string, needle: string): boolean {
  if (url.includes(needle)) return true;
  try {
    return decodeURIComponent(url).includes(needle);
  } catch {
    return false;
  }
}

function cachedEntryContainsCredentialValue(
  summary: HistorySummaryDto,
  cached: CachedEntryDetail | undefined,
  needle: string,
): boolean {
  if (needle === "") return true;
  if (urlContainsNeedle(summary.url, needle)) return true;
  if (!cached) return false;
  const { entry } = cached;
  if (entry.request.headers.some((h) => h.value.includes(needle))) return true;
  if (decoded(cached).req?.includes(needle)) return true;
  if (entry.response) {
    if (entry.response.headers.some((h) => h.value.includes(needle))) return true;
    if (decoded(cached).res?.includes(needle)) return true;
  }
  return false;
}

/** Checks whether a history entry's URL or cached request/response headers/body contain `needle`. */
export function entryContainsCredentialValue(
  summary: HistorySummaryDto,
  detail: HistoryEntryDto | undefined,
  needle: string,
): boolean {
  if (needle === "") return true;
  if (urlContainsNeedle(summary.url, needle)) return true;
  if (!detail) return false;
  if (detail.request.headers.some((h) => h.value.includes(needle))) return true;
  if (decodeBodyText(detail.request.body?.base64)?.includes(needle)) return true;
  if (detail.response) {
    if (detail.response.headers.some((h) => h.value.includes(needle))) return true;
    if (decodeBodyText(detail.response.body?.base64)?.includes(needle)) return true;
  }
  return false;
}

type Applied = { predicate: Predicate | null; errors: FilterError[] };
type Table = ReadonlyMap<string, boolean>;

// An invalid query must not clear the table, so the last valid predicate stays in force.
let lastGood: Predicate | null = null;

/** Answers for `re:` patterns, computed in a worker: pattern -> capped URL -> matched. */
const tables = signal<ReadonlyMap<string, Table>>(new Map());
/**
 * Patterns that blew the time budget, with the row count they failed on. A query using one is not
 * applied. Every pass retries them, so a transient overload (cold worker, busy machine) clears.
 */
const slow = signal<ReadonlyMap<string, number>>(new Map());

let runner: RegexRunner | null = null;
export const setRegexRunner = (r: RegexRunner | null): void => {
  runner = r;
  tables.value = new Map();
  slow.value = new Map();
};

/** Patterns of the current query, if it is valid. */
const querySources = computed<string[]>(() => {
  const r = compile(filterInput.value, { inScope: () => false });
  return r.ok ? regexSources(r.ast) : [];
});

/** Recompiles when the text, the intercept scope (for `in:scope`) or regex answers change. */
const applied = computed<Applied>(() => {
  const scope = intercept.value.state.scope;
  const tbl = tables.value;
  const result = compile(filterInput.value, {
    inScope: (e) =>
      inScopeRule(scope, { url: e.url, method: e.method, resourceType: e.resourceType }),
    regexTest: (source, input) => tbl.get(source)?.get(input),
  });
  if (!result.ok) return { predicate: lastGood, errors: result.errors };
  const sources = regexSources(result.ast);
  const tooSlow = sources.find((x) => slow.value.has(x));
  if (tooSlow !== undefined) {
    const at = Math.max(0, filterInput.value.indexOf(tooSlow));
    const error = {
      message: `Regex took over ${REGEX_BUDGET_MS} ms on ${slow.value.get(tooSlow)} rows; avoid nested or repeated optional parts`,
      start: at,
      end: at + tooSlow.length,
    };
    return { predicate: lastGood, errors: [error] };
  }
  // Until every pattern has answers the previous result stays on screen.
  if (sources.some((x) => !tbl.has(x))) return { predicate: lastGood, errors: [] };
  // Deliberate: only a fully answered, valid query becomes the fallback for later bad ones.
  lastGood = result.ast === null ? null : result.matches;
  return { predicate: lastGood, errors: [] };
});

let pass: Promise<unknown> = Promise.resolve();

/** Asks the worker about every row it has not seen, one pattern at a time, under its budget. */
async function refresh(): Promise<void> {
  const sources = querySources.peek();
  if (sources.length === 0) return;
  runner ??= browserRegexRunner();
  const rows = history.peek().byId;
  for (const source of sources) {
    const known = tables.peek().get(source) ?? new Map<string, boolean>();
    const todo = new Set<string>();
    for (const e of rows.values()) {
      const input = regexInput(e.url);
      if (!known.has(input)) todo.add(input);
    }
    if (known.size > 0 && todo.size === 0) continue;
    const inputs = [...todo];
    const answers = await runner.test(source, inputs);
    if (answers === "timeout") {
      // A timeout that lands after the pattern left the query must not stick to it.
      if (querySources.peek().includes(source)) {
        slow.value = new Map(slow.peek()).set(source, inputs.length);
      }
      continue;
    }
    if (slow.peek().has(source)) {
      const rest = new Map(slow.peek());
      rest.delete(source);
      slow.value = rest;
    }
    // Rebuilt from the rows present now, so evicted rows' answers do not pile up.
    const next = new Map<string, boolean>();
    const fresh = new Map(inputs.map((input, i) => [input, answers[i] === true]));
    for (const e of rows.values()) {
      const input = regexInput(e.url);
      const v = fresh.get(input) ?? known.get(input);
      if (v !== undefined) next.set(input, v);
    }
    // Only patterns still in the query keep their answers.
    const keep = new Map<string, Table>();
    for (const s of querySources.peek()) {
      keep.set(s, s === source ? next : (tables.peek().get(s) ?? new Map()));
    }
    tables.value = keep;
  }
}

effect(() => {
  const sources = querySources.value;
  void history.value;
  // A pattern that left the query may be tried again later.
  const still = new Map([...slow.peek()].filter(([x]) => sources.includes(x)));
  if (still.size !== slow.peek().size) slow.value = still;
  pass = pass.then(refresh).catch(() => undefined);
});

/** The compiled filter, or null when nothing narrows the table. Changes only when the query does. */
export const activePredicate = computed<Predicate | null>(() => applied.value.predicate);

export const filterErrors = computed(() => applied.value.errors);

/** History ids that pass the filter, in capture order. */
export const visibleIds = computed<readonly number[]>(() => {
  const { ids, byId } = history.value;
  const { predicate } = applied.value;
  const credNeedle = credentialValueFilter.value;
  if (predicate === null && !credNeedle) return ids;
  const details = credNeedle ? entryDetailCache.value : undefined;
  return ids.filter((id) => {
    const e = byId.get(id);
    if (e === undefined) return false;
    if (predicate !== null && !predicate(e)) return false;
    if (credNeedle && !cachedEntryContainsCredentialValue(e, details?.get(id), credNeedle)) {
      return false;
    }
    return true;
  });
});

/** Hosts seen in History, for autocomplete. */
export const knownHosts = computed<string[]>(() => {
  const hosts = new Set<string>();
  for (const e of history.value.byId.values()) {
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(e.url);
    const host = m?.[1]?.replace(/^[^@]*@/, "");
    if (host) hosts.add(host.toLowerCase());
    if (hosts.size >= 200) break;
  }
  return [...hosts].sort();
});
