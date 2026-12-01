import { darpanDark } from "./profiles/darpan-dark";
import { dracula } from "./profiles/dracula";
import { highContrast } from "./profiles/high-contrast";
import { light } from "./profiles/light";
import { monochrome } from "./profiles/monochrome";
import { solarizedDark } from "./profiles/solarized-dark";
import { solarizedLight } from "./profiles/solarized-light";
import { THEME_IDS, type Profile, type ThemeId, type ThemeSetting } from "./tokens";

export const PROFILES: readonly Profile[] = [
  darpanDark,
  light,
  dracula,
  monochrome,
  solarizedDark,
  solarizedLight,
  highContrast,
];

export const DEFAULT_THEME: ThemeId = "darpan-dark";

export function getProfile(id: ThemeId): Profile {
  const p = PROFILES.find((x) => x.id === id);
  if (!p) throw new Error(`unknown theme: ${id}`);
  return p;
}

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === "string" && (THEME_IDS as readonly string[]).includes(v);
}

/** Validates a value read from storage; anything unknown falls back to the default. */
export function parseThemeSetting(v: unknown): ThemeSetting {
  return v === "system" || isThemeId(v) ? v : DEFAULT_THEME;
}

/** "Follow system" maps the OS light/dark preference to the plain Light or Darpan Dark profile. */
export function resolveTheme(setting: ThemeSetting, systemDark: boolean): ThemeId {
  if (setting === "system") return systemDark ? "darpan-dark" : "light";
  return setting;
}
