import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type ChangeDesc,
  type Compartment,
  type Extension,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  gutter,
  GutterMarker,
  hoverTooltip,
  ViewPlugin,
} from "@codemirror/view";
import { effect } from "@preact/signals";
import { detectCredentials, type CredentialRules } from "../../shared/credentials";
import { credentialRules } from "../state/credential-rules";

export type CredentialDirection = "request" | "response";

/** Skip highlighting above 128 KB so large payloads never stall typing. */
export const MAX_HIGHLIGHT_CHARS = 128 * 1024;

/** Detection reruns this long after typing pauses; until then highlights follow the edits. */
export const HIGHLIGHT_REFRESH_MS = 150;

export type MappedCredentialMatch = {
  from: number;
  to: number;
  tooltip: string;
};

export type ComputedCredentialHighlights = {
  decorations: DecorationSet;
  gutterLines: number[];
  matches: MappedCredentialMatch[];
};

const EMPTY_HIGHLIGHTS: ComputedCredentialHighlights = {
  decorations: Decoration.none,
  gutterLines: [],
  matches: [],
};

const SECRET_MARK = Decoration.mark({ class: "cm-credential-secret" });

class SecretGutterMarker extends GutterMarker {
  override toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-credential-gutter-marker";
    el.textContent = "🔑";
    el.title = "Contains credential";
    return el;
  }
}

const SECRET_GUTTER_MARKER = new SecretGutterMarker();

function buildLfMapAndLineStarts(docText: string): {
  lfMap: Int32Array;
  lineStarts: number[];
} {
  const len = docText.length;
  const lfMap = new Int32Array(len + 1);
  const lineStarts: number[] = [0];
  let crCount = 0;
  for (let i = 0; i < len; i++) {
    const code = docText.charCodeAt(i);
    if (code === 13 && docText.charCodeAt(i + 1) === 10) {
      crCount++;
    }
    const lfPos = i + 1 - crCount;
    lfMap[i + 1] = lfPos;
    if (code === 10) lineStarts.push(lfPos);
  }
  return { lfMap, lineStarts };
}

function buildLfLineStarts(docText: string): number[] {
  const lineStarts: number[] = [0];
  for (let i = 0; i < docText.length; i++) {
    if (docText.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  return lineStarts;
}

/**
 * Runs credential detection on `docText` and maps each span into clamped LF offsets
 * suitable for CodeMirror decorations, gutter markers, and hover tooltips.
 */
export function computeCredentialHighlights(
  docText: string,
  docLength: number,
  direction: CredentialDirection,
  rules: CredentialRules,
): ComputedCredentialHighlights {
  if (docText.length > MAX_HIGHLIGHT_CHARS) return EMPTY_HIGHLIGHTS;

  const detected = detectCredentials(docText, { direction, rules });
  if (detected.length === 0) return EMPTY_HIGHLIGHTS;

  const hasCr = docText.includes("\r");
  const mapped = hasCr ? buildLfMapAndLineStarts(docText) : null;
  const lineStarts = mapped ? mapped.lineStarts : buildLfLineStarts(docText);
  const lfMap = mapped?.lfMap;

  const matches: MappedCredentialMatch[] = [];
  for (const item of detected) {
    if (!item.span) continue;
    const rawStart = Math.max(0, Math.min(docText.length, item.span.start));
    const rawEnd = Math.max(rawStart, Math.min(docText.length, item.span.end));
    const lfStart = lfMap ? (lfMap[rawStart] ?? 0) : rawStart;
    const lfEnd = lfMap ? (lfMap[rawEnd] ?? lfStart) : rawEnd;
    const from = Math.max(0, Math.min(docLength, lfStart));
    const to = Math.max(from, Math.min(docLength, lfEnd));
    if (from >= to) continue;
    matches.push({ from, to, tooltip: item.tooltip });
  }

  if (matches.length === 0) return EMPTY_HIGHLIGHTS;

  matches.sort((a, b) => a.from - b.from || a.to - b.to);

  const decorations = Decoration.set(
    matches.map((m) => SECRET_MARK.range(m.from, m.to)),
    true,
  );

  const lineSet = new Set<number>();
  for (const m of matches) {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((lineStarts[mid] ?? 0) <= m.from) lo = mid + 1;
      else hi = mid - 1;
    }
    lineSet.add(hi + 1);
  }

  return {
    decorations,
    gutterLines: [...lineSet].sort((a, b) => a - b),
    matches,
  };
}

/**
 * Carries highlights across an edit without detecting again: matches the edit did not touch move
 * with the text, the touched ones are dropped until the next detection.
 */
export function mapHighlights(
  value: ComputedCredentialHighlights,
  changes: ChangeDesc,
  doc: Text,
): ComputedCredentialHighlights {
  if (value.matches.length === 0) return value;
  const matches: MappedCredentialMatch[] = [];
  for (const m of value.matches) {
    if (changes.touchesRange(m.from, m.to)) continue;
    matches.push({ ...m, from: changes.mapPos(m.from, 1), to: changes.mapPos(m.to, -1) });
  }
  if (matches.length === 0) return EMPTY_HIGHLIGHTS;
  const lines = new Set<number>();
  for (const m of matches) lines.add(doc.lineAt(m.from).number);
  return {
    decorations: Decoration.set(matches.map((m) => SECRET_MARK.range(m.from, m.to))),
    gutterLines: [...lines].sort((a, b) => a - b),
    matches,
  };
}

const setHighlights = StateEffect.define<ComputedCredentialHighlights>();

/**
 * CodeMirror 6 extension that highlights detected credentials, marks their lines in a
 * dedicated gutter, and shows a text-only hover tooltip with credential metadata.
 */
export function credentialHighlightExtension(
  direction: CredentialDirection,
  rules: CredentialRules = credentialRules.peek(),
): Extension {
  const credField = StateField.define<ComputedCredentialHighlights>({
    create(state) {
      return computeCredentialHighlights(state.doc.toString(), state.doc.length, direction, rules);
    },
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setHighlights)) return e.value;
      return tr.docChanged ? mapHighlights(value, tr.changes, tr.state.doc) : value;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
  });

  // Whole-document detection runs once typing pauses, not on every keystroke.
  const refresh = ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
      update(u) {
        if (!u.docChanged) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const { doc } = view.state;
          const next = computeCredentialHighlights(doc.toString(), doc.length, direction, rules);
          view.dispatch({ effects: setHighlights.of(next) });
        }, HIGHLIGHT_REFRESH_MS);
      },
      destroy() {
        clearTimeout(timer);
      },
    };
  });

  const secretGutter = gutter({
    class: "cm-credential-gutter",
    markers: (view) => {
      const builder = new RangeSetBuilder<GutterMarker>();
      const totalLines = view.state.doc.lines;
      const { gutterLines } = view.state.field(credField);
      for (const lineNo of gutterLines) {
        if (lineNo >= 1 && lineNo <= totalLines) {
          const lineFrom = view.state.doc.line(lineNo).from;
          builder.add(lineFrom, lineFrom, SECRET_GUTTER_MARKER);
        }
      }
      return builder.finish();
    },
  });

  const tooltip = hoverTooltip((view, pos) => {
    const { matches } = view.state.field(credField);
    const match = matches.find((m) => pos >= m.from && pos <= m.to);
    if (!match) return null;
    return {
      pos: match.from,
      end: match.to,
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-credential-tooltip";
        dom.textContent = match.tooltip;
        return { dom };
      },
    };
  });

  return [credField, refresh, secretGutter, tooltip];
}

/**
 * Subscribes a CodeMirror view's credential compartment to `credentialRules.value`
 * changes and returns an unsubscribe callback.
 */
export function followCredentialRules(
  view: EditorView,
  compartment: Compartment,
  getDirection: () => CredentialDirection | undefined,
): () => void {
  let initial = true;
  return effect(() => {
    const rules = credentialRules.value;
    const direction = getDirection();
    if (initial) {
      initial = false;
      return;
    }
    const ext = direction ? credentialHighlightExtension(direction, rules) : [];
    view.dispatch({ effects: compartment.reconfigure(ext) });
  });
}
