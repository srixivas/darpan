import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const theme = EditorView.theme(
  {
    "&": { backgroundColor: "var(--bg)", color: "var(--text)", height: "100%" },
    ".cm-content": { fontFamily: "var(--mono)", fontSize: "12px" },
    ".cm-scroller": { overflow: "auto" },
    ".cm-gutters": { backgroundColor: "var(--panel)", color: "var(--muted)", border: "none" },
    "&.cm-focused": { outline: "none" },
    ".cm-selectionBackground, ::selection": { backgroundColor: "#2b4a80 !important" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.propertyName, t.tagName], color: "#7fb1ff" },
  { tag: [t.string, t.attributeValue], color: "#a5d6a7" },
  { tag: [t.number, t.bool, t.null], color: "#f2b866" },
  { tag: [t.keyword, t.angleBracket], color: "#c792ea" },
  { tag: [t.comment], color: "var(--muted)" },
]);

export const darkTheme = [theme, syntaxHighlighting(highlight)];
