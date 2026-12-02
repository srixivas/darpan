import { MAX_QUERY_CHARS } from "./query-lex";

export type FilterPreset = { name: string; query: string };

export const MAX_PRESETS = 50;
export const MAX_PRESET_NAME = 40;

/** Offered next to the user's own; they cannot be removed or overwritten. */
export const BUILT_IN_PRESETS: readonly FilterPreset[] = [
  { name: "API only", query: "mime:json OR mime:xml" },
  { name: "Errors", query: "status:4xx,5xx OR is:failed" },
  { name: "POSTs to target", query: "method:POST in:scope" },
];

/** Reads stored presets defensively: anything malformed is dropped, never thrown. */
export function parsePresets(value: unknown): FilterPreset[] {
  if (!Array.isArray(value)) return [];
  const out: FilterPreset[] = [];
  for (const item of value) {
    if (out.length >= MAX_PRESETS) break;
    if (typeof item !== "object" || item === null) continue;
    const { name, query } = item as Record<string, unknown>;
    if (typeof name !== "string" || typeof query !== "string") continue;
    const clean = name.trim();
    if (clean === "" || clean.length > MAX_PRESET_NAME || query.length > MAX_QUERY_CHARS) continue;
    if (out.some((p) => p.name === clean)) continue;
    out.push({ name: clean, query });
  }
  return out;
}

/** Adds or replaces the preset called `name`. Returns the list unchanged when it cannot be saved. */
export function savePreset(
  list: readonly FilterPreset[],
  name: string,
  query: string,
): FilterPreset[] {
  const clean = name.trim().slice(0, MAX_PRESET_NAME);
  if (clean === "" || BUILT_IN_PRESETS.some((p) => p.name === clean)) return [...list];
  const rest = list.filter((p) => p.name !== clean);
  if (rest.length >= MAX_PRESETS) return [...list];
  return [...rest, { name: clean, query }];
}
