import type { UiPluginTabContext } from "@darpan-extensions-ui";
import { stepTab, type PluginTabEntry } from "../plugins";
import { openPluginTab, pickSection, type Section } from "../state/nav";

type Tab = Section;

export const tabId = (t: Tab) => `tab-${t.toLowerCase()}`;
export const pluginKey = (id: string) => `plugin:${id}`;

/** Arrow keys move through the section tabs and then the plugin tabs, wrapping around. */
export function moveTab(tabs: readonly Tab[], plugins: readonly PluginTabEntry[], current: string) {
  return (e: KeyboardEvent): void => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const keys = [...tabs, ...plugins.map((p) => pluginKey(p.tab.id))];
    const next = stepTab<string>(keys, current, step);
    if (next === null) return;
    const plugin = plugins.find((p) => pluginKey(p.tab.id) === next);
    if (plugin) {
      openPluginTab(plugin.tab.id);
      document.getElementById(`tab-plugin-${plugin.tab.id}`)?.focus();
    } else {
      pickSection(next as Tab);
      document.getElementById(tabId(next as Tab))?.focus();
    }
  };
}

/** Calls the plugin's render inside its boundary, so a throw there stays there. */
export function PluginTabView({ entry, ctx }: { entry: PluginTabEntry; ctx: UiPluginTabContext }) {
  return <>{entry.tab.render(ctx)}</>;
}
