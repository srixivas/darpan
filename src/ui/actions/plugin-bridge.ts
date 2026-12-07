import type { DarpanUiPlugin, PluginActionDef } from "@darpan-extensions-ui";
import { recordUiPluginError } from "../plugins";
import type { ActionRegistry } from "./registry";
import { ACTION_GROUPS, ENABLED, type ActionDef, type ActionGroup } from "./types";

function normalizeGroup(group: ActionGroup | undefined): ActionGroup {
  if (group !== undefined && (ACTION_GROUPS as readonly string[]).includes(group)) {
    return group;
  }
  return "Inspect";
}

function toActionDef(pluginAction: PluginActionDef): ActionDef {
  return {
    id: pluginAction.id,
    label: pluginAction.label,
    ...(pluginAction.description !== undefined ? { description: pluginAction.description } : {}),
    ...(pluginAction.icon !== undefined ? { icon: pluginAction.icon } : {}),
    group: normalizeGroup(pluginAction.group),
    ...(pluginAction.priority !== undefined ? { priority: pluginAction.priority } : {}),
    ...(pluginAction.shortcut !== undefined ? { shortcut: pluginAction.shortcut } : {}),
    surfaces: pluginAction.surfaces,
    ...(pluginAction.primary !== undefined ? { primary: pluginAction.primary } : {}),
    ...(pluginAction.danger !== undefined ? { danger: pluginAction.danger } : {}),
    ...(pluginAction.secondary !== undefined ? { secondary: pluginAction.secondary } : {}),
    ...(pluginAction.testId !== undefined ? { testId: pluginAction.testId } : {}),
    enabled: pluginAction.enabled ?? (() => ENABLED),
    run: pluginAction.run,
  };
}

/**
 * Registers declarative actions from `UI_PLUGINS` into `registry`.
 * Plugin factories and duplicate/core ID collisions are isolated and surfaced via `pluginErrors`.
 */
export function registerUiPlugins(
  registry: ActionRegistry,
  plugins: readonly DarpanUiPlugin[],
  onPluginError: (pluginId: string, err: unknown) => void = recordUiPluginError,
): () => void {
  const cleanups: (() => void)[] = [];

  for (const plugin of plugins) {
    if (plugin.actions === undefined) continue;
    let declared: readonly PluginActionDef[];
    try {
      declared = typeof plugin.actions === "function" ? plugin.actions() : plugin.actions;
    } catch (err) {
      onPluginError(plugin.id, err);
      continue;
    }
    for (const item of declared) {
      try {
        cleanups.push(registry.registerAction(toActionDef(item), { pluginId: plugin.id }));
      } catch (err) {
        onPluginError(plugin.id, err);
      }
    }
  }

  return () => {
    for (const dispose of cleanups) dispose();
  };
}
