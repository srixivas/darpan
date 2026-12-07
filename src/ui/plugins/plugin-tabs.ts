import type { DarpanUiPlugin, UiPluginTab } from "../../extensions/ui";

export type PluginTabEntry = { readonly pluginId: string; readonly tab: UiPluginTab };

/** Reads every plugin's tabs; a plugin whose `tabs` throws is reported and left out. */
export function readPluginTabs(
  plugins: readonly DarpanUiPlugin[],
  onError: (pluginId: string, err: unknown) => void,
): PluginTabEntry[] {
  const out: PluginTabEntry[] = [];
  for (const plugin of plugins) {
    try {
      for (const tab of plugin.tabs ?? []) out.push({ pluginId: plugin.id, tab });
    } catch (err) {
      onError(plugin.id, err);
    }
  }
  return out;
}

/** The tab `step` places from `current` in `keys`, wrapping around; null when there are none. */
export function stepTab<T>(keys: readonly T[], current: T, step: 1 | -1): T | null {
  if (keys.length === 0) return null;
  const at = Math.max(0, keys.indexOf(current));
  return keys[(at + step + keys.length) % keys.length] ?? null;
}
