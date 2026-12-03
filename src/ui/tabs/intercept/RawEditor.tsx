import { history } from "@codemirror/commands";
import { highlightSelectionMatches } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { editorTheme, followTheme } from "../../components/cm-theme";
import { editorKeymap } from "../../format/raw-keys";
import { convertMenu } from "../../components/convert-menu";
import {
  credentialHighlightExtension,
  followCredentialRules,
  type CredentialDirection,
} from "../../components/credential-highlight";
import { useHighlightSpan, type HighlightSpan } from "../../components/highlight-span";
import { bodyKindOfRaw, rawLanguage } from "../../format/raw-lang";
import { registerPendingEdit } from "../../state/pending-edit";
import { credentialRules } from "../../state/credential-rules";

/** Typing pauses this long before the draft is reported. */
export const EDIT_REPORT_MS = 150;

type Props = {
  /** Text the editor opens with (the draft, or the original). */
  initial: string;
  /** The original message; replaces the text when it changes and nothing was edited. */
  original: string;
  edited: boolean;
  onChange: (text: string) => void;
  highlightSpan?: HighlightSpan | null;
  credentialDirection?: CredentialDirection | undefined;
};

/** Editable raw message. The parent keys it by item id so each item gets its own view. */
export function RawEditor({
  initial,
  original,
  edited,
  onChange,
  highlightSpan,
  credentialDirection,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cred = useRef(new Compartment());
  const change = useRef(onChange);
  const lastCredDir = useRef<CredentialDirection | undefined>(credentialDirection);
  change.current = onChange;

  useEffect(() => {
    // Reporting a keystroke copies the whole text and updates every surface; do it once typing
    // pauses, and right away when something is about to read the draft.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = (): void => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      if (view.current) change.current(view.current.state.doc.toString());
    };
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
            if (!u.docChanged) return;
            clearTimeout(timer);
            timer = setTimeout(flush, EDIT_REPORT_MS);
          }),
          EditorView.domEventHandlers({ blur: () => flush() }),
          editorTheme(),
          cred.current.of(
            credentialDirection
              ? credentialHighlightExtension(credentialDirection, credentialRules.peek())
              : [],
          ),
        ],
      }),
    });
    view.current = v;
    const unfollow = followTheme(v);
    const unfollowCred = followCredentialRules(v, cred.current, () => lastCredDir.current);
    const unregister = registerPendingEdit(flush);
    return () => {
      flush();
      unregister();
      unfollowCred();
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

  useEffect(() => {
    const v = view.current;
    if (!v || lastCredDir.current === credentialDirection) return;
    lastCredDir.current = credentialDirection;
    v.dispatch({
      effects: cred.current.reconfigure(
        credentialDirection
          ? credentialHighlightExtension(credentialDirection, credentialRules.peek())
          : [],
      ),
    });
  }, [credentialDirection]);

  useHighlightSpan(view, highlightSpan);

  return <div class="cm-host raw-editor" ref={host} data-testid="raw-editor" />;
}
