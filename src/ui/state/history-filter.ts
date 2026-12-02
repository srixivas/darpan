import { computed, signal } from "@preact/signals";
import { compile, type FilterError, type Predicate } from "../../shared/filter/query";
import { matches as inScopeRule } from "../../shared/filter/scope";
import { history } from "./bg-client";
import { intercept } from "./intercept-state";

/** What the user has typed in the History filter bar. */
export const filterInput = signal("");

type Applied = { predicate: Predicate | null; errors: FilterError[] };

// An invalid query must not clear the table, so the last valid predicate stays in force.
let lastGood: Predicate | null = null;

/** Recompiles when the text or the intercept scope (for `in:scope`) changes, not per row. */
const applied = computed<Applied>(() => {
  const scope = intercept.value.state.scope;
  const result = compile(filterInput.value, {
    inScope: (e) =>
      inScopeRule(scope, { url: e.url, method: e.method, resourceType: e.resourceType }),
  });
  if (result.ok) {
    lastGood = result.ast === null ? null : result.matches;
    return { predicate: lastGood, errors: [] };
  }
  return { predicate: lastGood, errors: result.errors };
});

export const filterErrors = computed(() => applied.value.errors);

/** History ids that pass the filter, in capture order. */
export const visibleIds = computed<readonly number[]>(() => {
  const { ids, byId } = history.value;
  const { predicate } = applied.value;
  if (predicate === null) return ids;
  return ids.filter((id) => {
    const e = byId.get(id);
    return e !== undefined && predicate(e);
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
