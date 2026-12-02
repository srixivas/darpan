import { history } from "@codemirror/commands";
import { highlightSelectionMatches } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { editorTheme, followTheme } from "../../components/cm-theme";
import { editorKeymap } from "../../format/raw-keys";
import { convertMenu } from "../../components/convert-menu";
import { useHighlightSpan, type HighlightSpan } from "../../components/highlight-span";
import { bodyKindOfRaw, rawLanguage } from "../../format/raw-lang";

type Props = {
  /** Text the editor opens with (the draft, or the original). */
  initial: string;
  /** The original message; replaces the text when it changes and nothing was edited. */
  original: string;
  edited: boolean;
  onChange: (text: string) => void;
  highlightSpan?: HighlightSpan | null;
};

/** Editable raw message. The parent keys it by item id so each item gets its own view. */
export function RawEditor({ initial, original, edited, onChange, highlightSpan }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: initial,
        extensions: [
          lineNumbers(),
          rawLanguage(bodyKindOfRaw(original)),
          EditorView.lineWrapping,
          convertMenu,
          history(),
          highlightSelectionMatches(),
          // Enter is bound explicitly (plain newline, no auto-indent); the shared keymap has no Enter.
          keymap.of([
            {
              key: "Enter",
              run: (target) => {
                target.dispatch(target.state.replaceSelection("\n"), { userEvent: "input" });
                return true;
              },
            },
          ]),
          keymap.of([...editorKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) change.current(u.state.doc.toString());
          }),
          editorTheme(),
        ],
      }),
    });
    view.current = v;
    const unfollow = followTheme(v);
    return () => {
      unfollow();
      v.destroy();
    };
    // Mount-once: the parent re-keys this component for another item.
  }, []);

  useEffect(() => {
    const v = view.current;
    // A late-arriving body replaces the text only if the user has not edited this item.
    if (!v || edited || v.state.doc.toString() === original) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: original } });
  }, [original]);

  useHighlightSpan(view, highlightSpan);

  return <div class="cm-host raw-editor" ref={host} data-testid="raw-editor" />;
}
