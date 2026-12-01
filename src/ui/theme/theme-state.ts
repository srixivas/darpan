import { signal } from "@preact/signals";
import { DEFAULT_THEME, parseThemeSetting, resolveTheme } from "./profiles";
import type { ThemeId, ThemeSetting } from "./tokens";

export const THEME_KEY = "darpan.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** What the user picked (a profile or "system"). */
export const themeSetting = signal<ThemeSetting>(DEFAULT_THEME);
/** The profile actually applied to the page. */
export const activeTheme = signal<ThemeId>(DEFAULT_THEME);

function apply(setting: ThemeSetting): void {
  themeSetting.value = setting;
  const id = resolveTheme(setting, window.matchMedia(DARK_QUERY).matches);
  activeTheme.value = id;
  document.documentElement.dataset["theme"] = id;
}

export async function setTheme(setting: ThemeSetting): Promise<void> {
  apply(setting);
  await chrome.storage.local.set({ [THEME_KEY]: setting });
}

/**
 * Applies the stored theme (await it before first render to avoid a flash) and keeps this
 * surface in sync with other surfaces and with the OS preference. Returns an unsubscribe.
 */
export async function initTheme(): Promise<() => void> {
  const stored = await chrome.storage.local.get(THEME_KEY);
  apply(parseThemeSetting(stored[THEME_KEY]));

  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[THEME_KEY];
    if (area === "local" && change) apply(parseThemeSetting(change.newValue));
  };
  const media = window.matchMedia(DARK_QUERY);
  const onMedia = () => {
    if (themeSetting.value === "system") apply("system");
  };
  chrome.storage.onChanged.addListener(onStorage);
  media.addEventListener("change", onMedia);
  return () => {
    chrome.storage.onChanged.removeListener(onStorage);
    media.removeEventListener("change", onMedia);
  };
}
