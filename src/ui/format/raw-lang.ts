import { StreamLanguage, StringStream, type StreamParser } from "@codemirror/language";
import { statusTags } from "./raw-tags";

/** How the body after the blank line is highlighted. */
export type BodyKind = "json" | "markup" | "form" | "plain";

type Phase = "method" | "afterMethod" | "target" | "version" | "status" | "reason";
type State = {
  section: "start" | "headers" | "body";
  /** Position within the start line. */
  phase: Phase;
  /** Query string / form body: next token is a name or a value. */
  inValue: boolean;
  inQuery: boolean;
  /** Lower-cased name of the header whose value is being read. */
  header: string;
  /** Cookie header: index of the `;`-separated pair, and whether we are after its `=`. */
  pair: number;
  pairValue: boolean;
  inComment: boolean;
  inTag: boolean;
  quote: string;
};

/** Longer lines are left plain past this point, so a minified megabyte line stays cheap. */
export const LINE_CAP = 2000;

/** Maps a MessageView language (or "none") to a body kind. */
export function bodyKindOf(language: "json" | "html" | "xml" | "form" | "none"): BodyKind {
  if (language === "none") return "plain";
  if (language === "html" || language === "xml") return "markup";
  return language;
}

/** Body kind for a raw message, from its Content-Type header (head only is scanned). */
export function bodyKindOfRaw(raw: string): BodyKind {
  const end = raw.search(/\r?\n\r?\n/);
  const head = end < 0 ? raw : raw.slice(0, end);
  const m = /^content-type:[ \t]*([^;\r\n]*)/im.exec(head);
  const mime = (m?.[1] ?? "").trim().toLowerCase();
  if (/json/.test(mime)) return "json";
  if (/html|xml/.test(mime)) return "markup";
  if (/x-www-form-urlencoded/.test(mime)) return "form";
  return "plain";
}

/** Query string or form body: `?`/`&`/`=` punctuation, names as properties, values as strings. */
function pairToken(stream: StringStream, state: State): string | null {
  if (stream.eatSpace()) return null;
  if (stream.eat(/[?&]/)) {
    state.inValue = false;
    return "punctuation";
  }
  if (stream.eat("=")) {
    state.inValue = true;
    return "punctuation";
  }
  stream.eatWhile(/[^?&=\s]/);
  return state.inValue ? "string" : "propertyName";
}

function statusTag(code: string): string {
  const c = code.charAt(0);
  return c === "2"
    ? "status2xx"
    : c === "3"
      ? "status3xx"
      : c === "4"
        ? "status4xx"
        : c === "5"
          ? "status5xx"
          : "number";
}

function startToken(stream: StringStream, state: State): string | null {
  if (stream.sol()) {
    if (stream.match(/^HTTP\/\S+/)) {
      state.phase = "status";
      return "meta";
    }
    if (stream.eatSpace()) return null;
    stream.eatWhile(/[^\s]/);
    state.phase = "afterMethod";
    return "keyword";
  }
  if (stream.eatSpace()) {
    if (state.phase === "afterMethod") state.phase = "target";
    else if (state.phase === "target") state.phase = "version";
    return null;
  }
  if (state.phase === "target") {
    if (!state.inQuery && stream.eat("?")) {
      state.inQuery = true;
      state.inValue = false;
      return "punctuation";
    }
    if (state.inQuery) return pairToken(stream, state);
    stream.eatWhile(/[^\s?]/);
    return "attributeName";
  }
  if (state.phase === "status") {
    state.phase = "reason";
    if (stream.match(/^\d{3}\b/)) return statusTag(stream.current());
  }
  if (state.phase === "reason") {
    stream.skipToEnd();
    return "comment";
  }
  stream.skipToEnd();
  return "meta";
}

function cookieValueToken(stream: StringStream, state: State): string | null {
  if (stream.eat(";")) {
    state.pair++;
    state.pairValue = false;
    return "punctuation";
  }
  if (stream.eat("=")) {
    state.pairValue = true;
    return "punctuation";
  }
  if (stream.eatSpace()) return null;
  if (state.pairValue) {
    stream.eatWhile(/[^;]/);
    return "string";
  }
  stream.eatWhile(/[^;=\s]/);
  return state.header === "set-cookie" && state.pair > 0 ? "keyword" : "propertyName";
}

function headToken(stream: StringStream, state: State): string | null {
  if (state.section === "start") {
    const tok = startToken(stream, state);
    // The start line is over once its last token has been read.
    if (stream.eol()) state.section = "headers";
    return tok;
  }
  if (stream.sol()) {
    state.pair = 0;
    state.pairValue = false;
    if (stream.match(/^[^:\s][^:]*/)) {
      state.header = stream.current().trim().toLowerCase();
      return "propertyName";
    }
    state.header = "";
    stream.next();
    return null;
  }
  if (stream.eat(":")) return "punctuation";
  if (state.header === "cookie" || state.header === "set-cookie") {
    return cookieValueToken(stream, state);
  }
  stream.skipToEnd();
  return "string";
}

function jsonToken(stream: StringStream): string | null {
  if (stream.eatSpace()) return null;
  if (stream.eat('"')) {
    let c: ReturnType<StringStream["next"]>;
    while ((c = stream.next()) !== undefined) {
      if (c === "\\") stream.next();
      else if (c === '"') break;
    }
    return stream.match(/^\s*:/, false) ? "propertyName" : "string";
  }
  if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) return "number";
  if (stream.match(/^(?:true|false)\b/)) return "bool";
  if (stream.match(/^null\b/)) return "null";
  if (stream.eat(/[{}[\],:]/)) return "punctuation";
  stream.next();
  return null;
}

function markupToken(stream: StringStream, state: State): string | null {
  if (state.inComment) {
    if (stream.skipTo("-->")) {
      stream.match("-->");
      state.inComment = false;
    } else stream.skipToEnd();
    return "comment";
  }
  if (state.quote) {
    const q = state.quote;
    if (stream.skipTo(q)) {
      stream.next();
      state.quote = "";
    } else stream.skipToEnd();
    return "attributeValue";
  }
  if (state.inTag) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^\/?>/)) {
      state.inTag = false;
      return "angleBracket";
    }
    if (stream.eat(/["']/)) {
      state.quote = stream.current();
      const q = state.quote;
      if (stream.skipTo(q)) {
        stream.next();
        state.quote = "";
      } else stream.skipToEnd();
      return "attributeValue";
    }
    if (stream.match(/^[^\s=/>"']+/)) return "attributeName";
    stream.next();
    return "punctuation";
  }
  if (stream.match("<!--")) {
    state.inComment = true;
    return "comment";
  }
  if (stream.match(/^<[!?/]?[A-Za-z_][^\s/>]*/) || stream.match(/^<[!?]/)) {
    state.inTag = true;
    return "tagName";
  }
  if (stream.match(/^&#?\w+;/)) return "meta";
  // Plain text up to the next markup start or entity.
  stream.eat(/./);
  stream.eatWhile(/[^<&]/);
  return null;
}

function resetMarkupState(state: State): void {
  state.inComment = false;
  state.inTag = false;
  state.quote = "";
}

/**
 * Walks the unhighlighted rest of a capped markup line with linear searches, so a comment, quote
 * or tag that closes after the cap does not leak into the following lines.
 */
function resolveTail(state: State, line: string, from: number): void {
  let i = from;
  while (i < line.length) {
    if (state.inComment) {
      const j = line.indexOf("-->", i);
      if (j < 0) return;
      state.inComment = false;
      i = j + 3;
    } else if (state.quote) {
      const j = line.indexOf(state.quote, i);
      if (j < 0) return;
      state.quote = "";
      i = j + 1;
    } else if (state.inTag) {
      const m = /["'>]/.exec(line.slice(i));
      if (!m) return;
      i += m.index + 1;
      if (m[0] === ">") state.inTag = false;
      else state.quote = m[0];
    } else {
      const j = line.indexOf("<", i);
      if (j < 0) return;
      if (line.startsWith("<!--", j)) {
        state.inComment = true;
        i = j + 4;
      } else {
        if (/^<[!?/]?[A-Za-z_]/.test(line.slice(j, j + 4))) state.inTag = true;
        i = j + 1;
      }
    }
  }
}

let cachedLine: { src: string; slice: string } | null = null;

function cappedStream(stream: StringStream): StringStream {
  if (stream.string.length <= LINE_CAP) return stream;
  if (cachedLine?.src !== stream.string) {
    cachedLine = { src: stream.string, slice: stream.string.slice(0, LINE_CAP) };
  }
  const capped = new StringStream(cachedLine.slice, 2, stream.indentUnit);
  capped.pos = stream.pos;
  capped.start = stream.start;
  return capped;
}

function readToken(stream: StringStream, state: State, kind: BodyKind): string | null {
  if (state.section !== "body") return headToken(stream, state);
  if (stream.sol()) state.inValue = false;
  // Notes the viewer puts in the body instead of content.
  if (
    stream.sol() &&
    stream.match(/^(?:\[binary body|\[body unavailable:|\[body truncated\]|… \d+ more bytes)/)
  ) {
    stream.skipToEnd();
    return "comment";
  }
  if (kind === "json") return jsonToken(stream);
  if (kind === "form") return pairToken(stream, state);
  if (kind === "markup") return markupToken(stream, state);
  stream.skipToEnd();
  return null;
}

/** Highlights the start line and headers of a raw HTTP message, then the body by `kind`. */
export function createRawParser(kind: BodyKind): StreamParser<State> {
  return {
    startState: () => ({
      section: "start",
      phase: "method",
      inValue: false,
      inQuery: false,
      header: "",
      pair: 0,
      pairValue: false,
      inComment: false,
      inTag: false,
      quote: "",
    }),
    blankLine(state) {
      // The first blank line ends the header block, wherever the message started.
      if (state.section !== "body") {
        state.section = "body";
        return;
      }
      // Inside a body a blank line keeps the markup state (comments span lines).
    },
    token(stream, state) {
      if (stream.pos >= LINE_CAP) {
        if (kind === "markup" && state.section === "body") {
          resolveTail(state, stream.string, stream.pos);
        } else resetMarkupState(state);
        stream.skipToEnd();
        return null;
      }
      const scan = cappedStream(stream);
      const tok = readToken(scan, state, kind);
      stream.pos = scan.pos;
      return tok;
    },
  };
}

export const rawParser = createRawParser("plain");

const languageCache = new Map<BodyKind, StreamLanguage<State>>();

export function rawLanguage(kind: BodyKind = "plain"): StreamLanguage<State> {
  const cached = languageCache.get(kind);
  if (cached) return cached;
  const lang = StreamLanguage.define({ ...createRawParser(kind), tokenTable: statusTags });
  languageCache.set(kind, lang);
  return lang;
}
