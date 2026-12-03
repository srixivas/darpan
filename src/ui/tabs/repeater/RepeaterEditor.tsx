import { history } from "@codemirror/commands";
import { highlightSelectionMatches } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "preact/hooks";
import { editorTheme, followTheme } from "../../components/cm-theme";
import { convertMenu } from "../../components/convert-menu";
import {
  credentialHighlightExtension,
  followCredentialRules,
} from "../../components/credential-highlight";
import { useHighlightSpan, type HighlightSpan } from "../../components/highlight-span";
import { editorKeymap } from "../../format/raw-keys";
import { bodyKindOfRaw, rawLanguage, type BodyKind } from "../../format/raw-lang";
import { credentialRules } from "../../state/credential-rules";

type Props = {
  value: string;
  onChange: (text: string) => void;
  highlightSpan?: HighlightSpan | null;
};

type LineEndingStyle = {
  headCrlf: boolean;
  bodyCrlf: boolean;
};

const normalizeNewlines = (s: string): string => s.replace(/\r\n|\r/g, "\n");

function detectLineEndings(raw: string): LineEndingStyle {
  const split = /\r?\n\r?\n/.exec(raw);
  const head = split ? raw.slice(0, split.index) : raw;
  const body = split ? raw.slice(split.index + split[0].length) : "";
  const headCrlf = /\r\n/.test(head);
  const bodyCrlf = body.length > 0 && /\r\n/.test(body) && !/(?<!\r)\n/.test(body);
  return { headCrlf, bodyCrlf };
}

function restoreLineEndings(text: string, style: LineEndingStyle): string {
  if (!style.headCrlf && !style.bodyCrlf) return text;
  const blankAt = text.indexOf("\n\n");
  if (blankAt < 0) return style.headCrlf ? text.replace(/\n/g, "\r\n") : text;
  const head = style.headCrlf
    ? text.slice(0, blankAt).replace(/\n/g, "\r\n")
    : text.slice(0, blankAt);
  const sep = style.headCrlf ? "\r\n\r\n" : "\n\n";
  const body = style.bodyCrlf
    ? text.slice(blankAt + 2).replace(/\n/g, "\r\n")
    : text.slice(blankAt + 2);
  return `${head}${sep}${body}`;
}

/**
 * Editable raw HTTP request for Repeater. Keyed by tab id by the parent so each tab keeps its
 * own undo history, while external value updates (history back/forward) sync without clobbering
 * active typing.
 */
export function RepeaterEditor({ value, onChange, highlightSpan }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const cred = useRef(new Compartment());
  const change = useRef(onChange);
  change.current = onChange;
  const syncing = useRef(false);
  const lastEmitted = useRef(normalizeNewlines(value));
  const lastKind = useRef<BodyKind>(bodyKindOfRaw(value));
  const lineEndings = useRef<LineEndingStyle>(detectLineEndings(value));

  useEffect(() => {
    const v = new EditorView({
      parent: host.current as HTMLElement,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          lang.current.of(rawLanguage(lastKind.current)),
          EditorView.lineWrapping,
          convertMenu,
          history(),
          highlightSelectionMatches(),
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
            if (!syncing.current && u.docChanged) {
              lastEmitted.current = u.state.doc.toString();
              change.current(restoreLineEndings(lastEmitted.current, lineEndings.current));
            }
          }),
          editorTheme(),
          cred.current.of(credentialHighlightExtension("request", credentialRules.peek())),
        ],
      }),
    });
    view.current = v;
    const unfollow = followTheme(v);
    const unfollowCred = followCredentialRules(v, cred.current, () => "request");
    return () => {
      unfollowCred();
      unfollow();
      v.destroy();
    };
    // Mount-once per tab; the parent re-keys this component on tab switch.
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const next = normalizeNewlines(value);
    if (next !== lastEmitted.current && v.state.doc.toString() !== next) {
      lastEmitted.current = next;
      lineEndings.current = detectLineEndings(value);
      syncing.current = true;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
      syncing.current = false;
    }
    const nextKind = bodyKindOfRaw(value);
    if (nextKind !== lastKind.current) {
      lastKind.current = nextKind;
      v.dispatch({ effects: lang.current.reconfigure(rawLanguage(nextKind)) });
    }
  }, [value]);

  useHighlightSpan(view, highlightSpan);

  return <div class="cm-host raw-editor" ref={host} data-testid="repeater-request-editor" />;
}
