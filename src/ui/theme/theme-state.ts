import { signal } from "@preact/signals";
import { DEFAULT_THEME, parseThemeSetting, resolveTheme } from "./profiles";
import type { ThemeId, ThemeSetting } from "./tokens";

export const THEME_KEY = "darpan.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** What the user picked (a profile or "system"). */
export const themeSetting = signal<ThemeSetting>(DEFAULT_THEME);
/** The profile actually applied to the page. */
export const activeTheme = signal<ThemeId>(DEFAULT_THEME);

/** `persist: false` is for the storage-failure fallback, which must not overwrite the mirror. */
function apply(setting: ThemeSetting, persist = true): void {
  themeSetting.value = setting;
  const id = resolveTheme(setting, window.matchMedia(DARK_QUERY).matches);
  activeTheme.value = id;
  document.documentElement.dataset["theme"] = id;
  if (persist) mirror(setting);
}

/** Lets /theme-boot.js paint the right colours synchronously on the next page load. */
function mirror(setting: ThemeSetting): void {
  try {
    localStorage.setItem(THEME_KEY, setting);
  } catch {
    // Boot falls back to the default; chrome.storage.local still holds the choice.
  }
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
  // Listeners go first so a change landing while the initial read is in flight is not lost.
  let changedDuringLoad = false;
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[THEME_KEY];
    if (area !== "local" || !change) return;
    changedDuringLoad = true;
    apply(parseThemeSetting(change.newValue));
  };
  const media = window.matchMedia(DARK_QUERY);
  const onMedia = () => {
    if (themeSetting.value === "system") apply("system");
  };
  chrome.storage.onChanged.addListener(onStorage);
  media.addEventListener("change", onMedia);

  try {
    const stored = await chrome.storage.local.get(THEME_KEY);
    if (!changedDuringLoad) apply(parseThemeSetting(stored[THEME_KEY]));
  } catch {
    if (!changedDuringLoad) apply(DEFAULT_THEME, false);
  }
  return () => {
    chrome.storage.onChanged.removeListener(onStorage);
    media.removeEventListener("change", onMedia);
  };
}
