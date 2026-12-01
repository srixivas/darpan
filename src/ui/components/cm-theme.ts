import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { effect } from "@preact/signals";
import { Compartment, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { status2xx, status3xx, status4xx, status5xx } from "../format/raw-tags";
import { getProfile } from "../theme/profiles";
import { activeTheme } from "../theme/theme-state";

const v = (token: string): string => `var(--ed-${token})`;

/**
 * One editor theme for every profile. Colours are CSS variables resolved at paint time, so a
 * profile switch recolours existing editor views. Only the `dark` flag (which picks CodeMirror's
 * built-in light/dark defaults for panels and tooltips) needs a reconfigure, done by `followTheme`.
 */
function createEditorTheme(dark: boolean): Extension {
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
    { dark },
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
    { tag: status2xx, color: "var(--s2xx)" },
    { tag: status3xx, color: "var(--s3xx)" },
    { tag: status4xx, color: "var(--s4xx)" },
    { tag: status5xx, color: "var(--s5xx)" },
    { tag: [t.invalid], color: v("invalid") },
  ]);

  return [theme, syntaxHighlighting(highlight)];
}

const compartment = new Compartment();

/** Extension for a new editor view; pair it with `followTheme(view)`. */
export function editorTheme(): Extension {
  return compartment.of(createEditorTheme(getProfile(activeTheme.peek()).isDark));
}

/** Keeps a view's `dark` flag in step with the active profile. Returns an unsubscribe. */
export function followTheme(view: EditorView): () => void {
  return effect(() => {
    const dark = getProfile(activeTheme.value).isDark;
    view.dispatch({ effects: compartment.reconfigure(createEditorTheme(dark)) });
  });
}
