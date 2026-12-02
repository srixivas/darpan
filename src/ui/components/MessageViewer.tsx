import { html } from "@codemirror/lang-html";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import type { Language } from "../format/message-view";
import { editorTheme, followTheme } from "./cm-theme";
import { convertMenu } from "./convert-menu";

const LANGS: Record<Language, () => Extension> = {
  json: json,
  html: html,
  xml: xml,
  none: () => [],
};

type Props = { text: string; language: Language; testId?: string };

/** Read-only CodeMirror view. Created once per mount; later props update it via transactions. */
export function MessageViewer({ text, language, testId }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
          EditorView.lineWrapping,
          convertMenu,
          editorTheme(),
          lang.current.of(LANGS[language]()),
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

  useEffect(() => {
    view.current?.dispatch({ effects: lang.current.reconfigure(LANGS[language]()) });
  }, [language]);

  return <div class="cm-host" ref={host} data-testid={testId} />;
}
