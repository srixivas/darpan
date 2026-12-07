import type { LlmExchange } from "../../src/shared/llm";
import {
  loadBundleInputs,
  scopeIds,
  type EntryFetcher,
  type LoadOptions,
} from "../../src/ui/state/bundle-export";
import { MAX_EXCHANGES } from "./prompt";

/** What the prompt is about: the entries added with "Ask AI", or what the History filter shows. */
export type AiScope = "selected" | "filter";

export type ScopeInput = LoadOptions & {
  scope: AiScope;
  selection: readonly number[];
  /** History ids the current filter shows, oldest first. */
  visible: readonly number[];
  fetchEntry: EntryFetcher;
};

export type ScopeResult = {
  exchanges: LlmExchange[];
  /** Entries in the scope before the cap. */
  total: number;
  /** Newer filtered entries left out by the cap. */
  cutBy: number;
  /** No longer in History. */
  missing: number;
  /** Left out because their tab was incognito or its state is unknown. */
  excluded: number;
  aborted: boolean;
};

/**
 * Loads the scope with the export bundle's loader, capped at what one prompt may carry. Like the
 * export, it fails closed: only entries known to come from a normal tab are kept.
 */
export async function loadScope(input: ScopeInput): Promise<ScopeResult> {
  const selected = input.scope === "selected";
  const { ids, cutBy } = selected
    ? { ids: input.selection.slice(0, MAX_EXCHANGES), cutBy: 0 }
    : scopeIds("filter", null, input.visible, MAX_EXCHANGES);
  const total = selected ? ids.length : input.visible.length;
  const { inputs, missing, aborted } = await loadBundleInputs(ids, input.fetchEntry, {
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.onProgress ? { onProgress: input.onProgress } : {}),
  });
  const kept = inputs.filter((i) => i.incognito === false);
  const exchanges = kept.map(({ request, response, durationMs, error }): LlmExchange => ({
    request,
    ...(response ? { response } : {}),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(error === undefined ? {} : { error }),
  }));
  return { exchanges, total, cutBy, missing, excluded: inputs.length - kept.length, aborted };
}
