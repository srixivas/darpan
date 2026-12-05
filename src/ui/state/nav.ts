import { signal } from "@preact/signals";

export const WIDE_TABS = ["Dashboard", "History", "Intercept", "Repeater", "Settings"] as const;
export const NARROW_TABS = ["History", "Intercept", "Repeater", "Dashboard", "Settings"] as const;

export type Section = (typeof WIDE_TABS)[number];

/** Active top-level UI section, shared so actions like Send to Repeater can switch to Repeater. */
export const section = signal<Section>("Dashboard");
export const activePluginTab = signal<string | null>(null);

export function openSection(next: Section): void {
  activePluginTab.value = null;
  section.value = next;
}

export function openPluginTab(tabId: string): void {
  activePluginTab.value = tabId;
}

/**
 * Narrow layouts land on History even though `section` starts at Dashboard; the Dashboard tab
 * there only shows once the user has chosen it.
 */
export const dashboardPicked = signal(false);

export function pickSection(next: Section): void {
  if (next === "Dashboard") dashboardPicked.value = true;
  activePluginTab.value = null;
  section.value = next;
}
