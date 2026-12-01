import { StringStream } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { rawParser } from "./raw-lang";

/** Tokenises a whole message line by line; returns [text, token] pairs. */
function tokens(doc: string): [string, string | null][] {
  const state = rawParser.startState?.(2) ?? { section: "start" as const };
  const out: [string, string | null][] = [];
  for (const line of doc.split("\n")) {
    const stream = new StringStream(line, 2, 2);
    if (line === "") {
      rawParser.blankLine?.(state, 2);
      continue;
    }
    while (!stream.eol()) {
      stream.start = stream.pos;
      const tok = rawParser.token(stream, state);
      if (stream.pos === stream.start) throw new Error("tokenizer made no progress");
      out.push([stream.current(), tok]);
    }
  }
  return out;
}

describe("raw message highlighting", () => {
  it("marks request line, header names and values", () => {
    const t = tokens("GET /a HTTP/1.1\nHost: example.com");
    expect(t[0]).toEqual(["GET", "keyword"]);
    expect(t).toContainEqual(["Host", "propertyName"]);
    expect(t).toContainEqual([" example.com", "string"]);
  });
  it("marks the status code on a response line", () => {
    const t = tokens("HTTP/1.1 200 OK");
    expect(t).toContainEqual(["200", "number"]);
  });
  it("leaves the body unstyled after the blank line", () => {
    const t = tokens("POST / HTTP/1.1\nA: b\n\nA: not-a-header");
    expect(t.at(-1)?.[1]).toBeNull();
  });
  it("never stalls on odd lines", () => {
    expect(() => tokens("\u0000\n:\n::\nx")).not.toThrow();
  });
});
