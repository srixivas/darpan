import type { Profile } from "../tokens";

/**
 * Official Solarized accents on base03/base02. Body text is base1 rather than base0 because
 * base0 is 4.1:1 on the base02 panel; base0 stays as `muted` (4.75:1 on the background).
 * Syntax and invalid colours are lightened 8-25% toward white to reach 4.5:1 on base03; selection
 * and chip tints are darkened for 4.5:1 with body text. The gutter text is base1 (base0 is 4.1:1 on base02). Raised/border/selection tints are mixes of base03, base02 and base01 (not published colours).
 */
export const solarizedDark: Profile = {
  id: "solarized-dark",
  label: "Solarized Dark",
  isDark: true,
  tokens: {
    bg: "#002b36",
    panel: "#073642",
    raised: "#0a3a46",
    border: "#0f4553",
    "border-strong": "#586e75",
    text: "#93a1a1",
    muted: "#839496",
    accent: "#268bd2",
    "on-accent": "#002b36",
    focus: "#2aa198",
    danger: "#dc322f",
    warn: "#cb4b16",
    ok: "#859900",
    info: "#268bd2",
    s1xx: "#839496",
    s2xx: "#859900",
    s3xx: "#268bd2",
    s4xx: "#b58900",
    s5xx: "#dc322f",
    "marker-intercepted": "#b58900",
    "marker-edited": "#2aa198",
    selected: "#0a3a4a",
    "selected-soft": "#0a3c49",
    "chip-bg": "#093a47",
    "warn-bg": "#333308",
    "dot-on": "#859900",
    "dot-off": "#dc322f",
    backdrop: "rgb(0 0 0 / 60%)",
    "input-bg": "#002b36",
    "ed-bg": "#002b36",
    "ed-text": "#93a1a1",
    "ed-gutter-bg": "#073642",
    "ed-gutter-fg": "#93a1a1",
    "ed-selection": "#083b49",
    "ed-cursor": "#93a1a1",
    "ed-keyword": "#859900",
    "ed-string": "#2aa198",
    "ed-number": "#dd629e",
    "ed-property": "#3794d6",
    "ed-tag": "#3794d6",
    "ed-attr": "#b58900",
    "ed-comment": "#839496",
    "ed-meta": "#d67147",
    "ed-invalid": "#e56563",
  },
};
