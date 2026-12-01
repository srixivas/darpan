import { StreamLanguage } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { rawParser } from "../format/raw-lang";
import { editorTheme, followTheme } from "./cm-theme";

type Props = { text: string; testId?: string };

/**
 * Read-only CodeMirror view of one whole HTTP message, head and body in a single scroll. The head
 * is highlighted; the body stays plain because it may be any content type. Created once per mount; later props update it via transactions.
 */
export function MessageViewer({ text, testId }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          editorTheme(),
          StreamLanguage.define(rawParser),
        ],
      }),
    });
    view.current = v;
    const unfollow = followTheme(v);
    return () => {
      unfollow();
      v.destroy();
    };
    // Mount-once on purpose; the effects below push changes into this view.
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  return <div class="cm-host" ref={host} data-testid={testId} />;
}
