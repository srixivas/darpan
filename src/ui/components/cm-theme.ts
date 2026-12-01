import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const v = (token: string): string => `var(--ed-${token})`;

/**
 * One editor theme for every profile. Colours are CSS variables resolved at paint time, so a
 * profile switch recolours existing editor views without reconfiguring or recreating them.
 */
export function createEditorTheme(): Extension {
  const theme = EditorView.theme(
    {
      "&": { backgroundColor: v("bg"), color: v("text"), height: "100%" },
      ".cm-content": { fontFamily: "var(--mono)", fontSize: "12px", caretColor: v("cursor") },
      ".cm-scroller": { overflow: "auto" },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: v("cursor") },
      ".cm-gutters": { backgroundColor: v("gutter-bg"), color: v("gutter-fg"), border: "none" },
      "&.cm-focused": { outline: "none" },
      ".cm-selectionBackground, ::selection": { backgroundColor: `${v("selection")} !important` },
    },
    { dark: true },
  );

  const highlight = HighlightStyle.define([
    { tag: [t.propertyName], color: v("property") },
    { tag: [t.tagName], color: v("tag") },
    { tag: [t.attributeName], color: v("attr") },
    { tag: [t.string, t.attributeValue], color: v("string") },
    { tag: [t.number, t.bool, t.null], color: v("number") },
    { tag: [t.keyword, t.angleBracket], color: v("keyword") },
    { tag: [t.comment], color: v("comment") },
    { tag: [t.meta, t.processingInstruction, t.documentMeta], color: v("meta") },
    { tag: [t.invalid], color: v("invalid") },
  ]);

  return [theme, syntaxHighlighting(highlight)];
}

export const editorTheme = createEditorTheme();
