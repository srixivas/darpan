import { StreamLanguage, type StreamParser } from "@codemirror/language";

type Section = "start" | "headers" | "body";
type State = { section: Section };

/**
 * Highlights the start line and header lines of a raw HTTP message; the body stays plain because
 * it may be any content type.
 */
export const rawParser: StreamParser<State> = {
  startState: () => ({ section: "start" }),
  blankLine(state) {
    // The first blank line ends the header block, wherever the message started.
    state.section = "body";
  },
  token(stream, state) {
    if (state.section === "body") {
      stream.skipToEnd();
      return null;
    }
    if (state.section === "start") {
      if (stream.sol()) {
        stream.eatWhile(/[^\s]/);
        // A start line with only a method still ends the line.
        if (stream.eol()) state.section = "headers";
        return "keyword";
      }
      if (stream.eatSpace()) return null;
      if (stream.match(/^\d{3}\b/)) return "number";
      stream.skipToEnd();
      state.section = "headers";
      return "string";
    }
    if (stream.sol()) {
      if (stream.match(/^[^:\s][^:]*/)) return "propertyName";
      stream.next();
      return null;
    }
    if (stream.eat(":")) return "punctuation";
    stream.skipToEnd();
    return "string";
  },
};

export const rawLanguage = StreamLanguage.define(rawParser);
