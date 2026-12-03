/** Every semantic colour token. Profiles supply a value for each; CSS uses `var(--<name>)`. */
export const TOKEN_NAMES = [
  "bg",
  "panel",
  "raised",
  "border",
  "border-strong",
  "text",
  "muted",
  "accent",
  "on-accent",
  "focus",
  "danger",
  "warn",
  "ok",
  "info",
  "s1xx",
  "s2xx",
  "s3xx",
  "s4xx",
  "s5xx",
  "pill-fg",
  "pill-get",
  "pill-post",
  "pill-put",
  "pill-delete",
  "pill-other",
  "pill-s2xx",
  "pill-s3xx",
  "pill-s4xx",
  "pill-s5xx",
  "pill-json",
  "pill-html",
  "pill-js",
  "pill-css",
  "pill-image",
  "pill-font",
  "pill-xml",
  "pill-form",
  "pill-options",
  "pill-idle",
  "pill-text",
  "pill-bin",
  "marker-intercepted",
  "marker-edited",
  "selected",
  "selected-soft",
  "chip-bg",
  "warn-bg",
  "dot-on",
  "dot-off",
  "backdrop",
  "input-bg",
  "ed-bg",
  "ed-text",
  "ed-gutter-bg",
  "ed-gutter-fg",
  "ed-selection",
  "ed-cursor",
  "ed-keyword",
  "ed-string",
  "ed-number",
  "ed-property",
  "ed-tag",
  "ed-attr",
  "ed-comment",
  "ed-meta",
  "ed-invalid",
  "secret-fg",
  "secret-bg",
  "secret-border",
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
export type Tokens = Record<TokenName, string>;

export const THEME_IDS = [
  "darpan-dark",
  "light",
  "dracula",
  "monochrome",
  "solarized-dark",
  "solarized-light",
  "high-contrast",
] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type ThemeSetting = ThemeId | "system";

export interface Profile {
  id: ThemeId;
  label: string;
  isDark: boolean;
  tokens: Tokens;
}
