import type { Profile } from "../tokens";

/**
 * Official Solarized on base3/base2. Text is base02 (base01 is 4.4:1 on the base2 panel) and
 * muted is base01. Green and yellow are 2.9:1 on base3, so the status/ok/warn roles use darker
 * mixes (#7a8c00, #9a7400) that reach 3:1; gutter text (#566c73) and strings (#299e95) are base01
 * and cyan darkened 2% to reach 4.5:1 and 3:1. Other accents are published values.
 */
export const solarizedLight: Profile = {
  id: "solarized-light",
  label: "Solarized Light",
  isDark: false,
  tokens: {
    bg: "#fdf6e3",
    panel: "#eee8d5",
    raised: "#e6dfc8",
    border: "#ddd6c1",
    "border-strong": "#93a1a1",
    text: "#073642",
    muted: "#586e75",
    accent: "#268bd2",
    "on-accent": "#fdf6e3",
    focus: "#268bd2",
    danger: "#dc322f",
    warn: "#cb4b16",
    ok: "#7a8c00",
    info: "#268bd2",
    s1xx: "#586e75",
    s2xx: "#7a8c00",
    s3xx: "#268bd2",
    s4xx: "#cb4b16",
    s5xx: "#dc322f",
    "marker-intercepted": "#9a7400",
    "marker-edited": "#cb4b16",
    selected: "#cfe0e3",
    "selected-soft": "#f1ead2",
    "chip-bg": "#e4ddc8",
    "warn-bg": "#f3e3a8",
    "dot-on": "#7a8c00",
    "dot-off": "#dc322f",
    backdrop: "rgb(0 43 54 / 40%)",
    "input-bg": "#fdf6e3",
    "ed-bg": "#fdf6e3",
    "ed-text": "#073642",
    "ed-gutter-bg": "#eee8d5",
    "ed-gutter-fg": "#566c73",
    "ed-selection": "#cfe0e3",
    "ed-cursor": "#073642",
    "ed-keyword": "#7a8c00",
    "ed-string": "#299e95",
    "ed-number": "#d33682",
    "ed-property": "#268bd2",
    "ed-tag": "#268bd2",
    "ed-attr": "#9a7400",
    "ed-comment": "#586e75",
    "ed-meta": "#cb4b16",
    "ed-invalid": "#dc322f",
  },
};
