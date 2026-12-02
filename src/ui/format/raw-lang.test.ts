import { StringStream } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { LINE_CAP, bodyKindOfRaw, createRawParser, type BodyKind } from "./raw-lang";

/** Tokenises a whole message line by line; returns [text, token] pairs. */
function tokens(doc: string, kind: BodyKind = "plain"): [string, string | null][] {
  const rawParser = createRawParser(kind);
  const state = (rawParser.startState as (n: number) => never)(2);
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
    expect(t).toContainEqual(["200", "status2xx"]);
  });
  it("leaves the body unstyled after the blank line", () => {
    const t = tokens("POST / HTTP/1.1\nA: b\n\nA: not-a-header");
    expect(t.at(-1)?.[1]).toBeNull();
  });
  it("never stalls on odd lines", () => {
    expect(() => tokens("\u0000\n:\n::\nx")).not.toThrow();
    expect(() => tokens(" GET / HTTP/1.1")).not.toThrow();
    expect(() => tokens("POST / HTTP/1.1\n\na=1 b=2 ", "form")).not.toThrow();
  });
});

describe("body highlighting", () => {
  const head = "POST / HTTP/1.1\nA: b\n\n";
  it("tokenizes JSON", () => {
    const t = tokens(head + '{"k": "v", "n": -1.5e3, "b": true, "z": null}', "json");
    expect(t).toContainEqual(['"k"', "propertyName"]);
    expect(t).toContainEqual(['"v"', "string"]);
    expect(t).toContainEqual(["-1.5e3", "number"]);
    expect(t).toContainEqual(["true", "bool"]);
    expect(t).toContainEqual(["null", "null"]);
    expect(t).toContainEqual(["{", "punctuation"]);
  });
  it("tokenizes markup, with comments and tags spanning lines", () => {
    const t = tokens(
      head + '<a href="x" id=\'y\'>t &amp; u</a>\n<!-- c\nd -->\n<p\nclass="z">',
      "markup",
    );
    expect(t).toContainEqual(["<a", "tagName"]);
    expect(t).toContainEqual(["href", "attributeName"]);
    expect(t).toContainEqual(['"x"', "attributeValue"]);
    expect(t).toContainEqual(["&amp;", "meta"]);
    expect(t).toContainEqual(["<!--", "comment"]);
    expect(t).toContainEqual(["d -->", "comment"]);
    expect(t).toContainEqual([" c", "comment"]);
    expect(t).toContainEqual(['"z"', "attributeValue"]);
    expect(t.at(-1)).toEqual([">", "angleBracket"]);
  });
  it("leaves plain bodies untokenized", () => {
    expect(tokens(head + '{"k": 1}', "plain").at(-1)?.[1]).toBeNull();
  });
  it("stops highlighting very long lines", () => {
    const long = "[" + "1,".repeat(LINE_CAP);
    const t = tokens(head + long, "json");
    const bodyTokens = t.slice(t.findIndex(([x]) => x === "["));
    const styled = bodyTokens.filter(([, k]) => k !== null).reduce((n, [x]) => n + x.length, 0);
    expect(styled).toBeLessThanOrEqual(LINE_CAP);
    expect(t.at(-1)?.[1]).toBeNull();
  });
  it("caps single huge tokens at LINE_CAP", () => {
    const t = tokens(head + '"' + "a".repeat(LINE_CAP * 2) + '"', "json");
    const bodyTokens = t.slice(t.findIndex(([x]) => x.startsWith('"')));
    const styled = bodyTokens.filter(([, k]) => k !== null).reduce((n, [x]) => n + x.length, 0);
    expect(styled).toBeLessThanOrEqual(LINE_CAP);
    expect(t.at(-1)?.[1]).toBeNull();
  });
  it("resets markup state when a comment, quoted attribute, or tag crosses LINE_CAP", () => {
    const cases = [
      `<!-- ${"a".repeat(LINE_CAP)} -->`,
      `<div data-x="${"a".repeat(LINE_CAP)}">`,
      `<div ${"a=1 ".repeat(LINE_CAP)}>`,
    ];
    for (const longLine of cases) {
      const t = tokens(`${head}${longLine}\n<p>ok</p>`, "markup");
      expect(t.slice(-5)).toEqual([
        ["<p", "tagName"],
        [">", "angleBracket"],
        ["ok", null],
        ["</p", "tagName"],
        [">", "angleBracket"],
      ]);
    }
  });
  it("carries a still-open comment, quote or tag across a capped line", () => {
    const pad = "a".repeat(LINE_CAP);
    const comment = tokens(`${head}<!-- ${pad}\nstill <b> -->\n<i>`, "markup");
    expect(comment).toContainEqual(["still <b> -->", "comment"]);
    expect(comment.at(-2)).toEqual(["<i", "tagName"]);
    const quote = tokens(`${head}<a x="${pad}\ny" z>\n<i>`, "markup");
    expect(quote).toContainEqual(['y"', "attributeValue"]);
    expect(quote.at(-2)).toEqual(["<i", "tagName"]);
    const tag = tokens(`${head}<a ${pad}\nq>\n<i>`, "markup");
    expect(tag).toContainEqual(["q", "attributeName"]);
    expect(tag.at(-2)).toEqual(["<i", "tagName"]);
  });
  it("keeps head state across lines and ignores a body's own blank lines", () => {
    const t = tokens("GET / HTTP/1.1\nA: b\n\n[1,\n\n2]", "json");
    expect(t).toContainEqual(["2", "number"]);
    expect(t).toContainEqual(["A", "propertyName"]);
  });
  it("picks the body kind from raw content type", () => {
    expect(bodyKindOfRaw("POST / HTTP/1.1\nContent-Type: application/json; x=1\n\n{}")).toBe(
      "json",
    );
    expect(bodyKindOfRaw("HTTP/1.1 200 OK\r\ncontent-type: text/html\r\n\r\n")).toBe("markup");
    expect(bodyKindOfRaw("GET / HTTP/1.1\n\ncontent-type: application/json")).toBe("plain");
  });
});

describe("IDE-style message colours", () => {
  it("splits the request target into path and query parts", () => {
    const t = tokens("GET /a/b?x=1&y=two HTTP/1.1").filter(([, k]) => k !== null);
    expect(t).toEqual([
      ["GET", "keyword"],
      ["/a/b", "attributeName"],
      ["?", "punctuation"],
      ["x", "propertyName"],
      ["=", "punctuation"],
      ["1", "string"],
      ["&", "punctuation"],
      ["y", "propertyName"],
      ["=", "punctuation"],
      ["two", "string"],
      ["HTTP/1.1", "meta"],
    ]);
  });
  it("colours the response status by class and keeps the version as meta", () => {
    expect(tokens("HTTP/1.1 200 OK").filter(([, k]) => k !== null)).toEqual([
      ["HTTP/1.1", "meta"],
      ["200", "status2xx"],
      ["OK", "comment"],
    ]);
    for (const [code, tag] of [
      ["301", "status3xx"],
      ["404", "status4xx"],
      ["503", "status5xx"],
    ] as const) {
      expect(tokens(`HTTP/2 ${code} X`)).toContainEqual([code, tag]);
    }
  });
  it("splits header name, colon and value", () => {
    const t = tokens("GET / HTTP/1.1\nHost: example.com");
    expect(t.slice(-3)).toEqual([
      ["Host", "propertyName"],
      [":", "punctuation"],
      [" example.com", "string"],
    ]);
  });
  it("colours Cookie pairs", () => {
    const t = tokens("GET / HTTP/1.1\nCookie: a=1; b=2");
    expect(t).toContainEqual(["a", "propertyName"]);
    expect(t).toContainEqual(["1", "string"]);
    expect(t).toContainEqual([";", "punctuation"]);
    expect(t).toContainEqual(["b", "propertyName"]);
  });
  it("colours Set-Cookie attributes as keywords", () => {
    const t = tokens("HTTP/1.1 200 OK\nSet-Cookie: id=9; Path=/; HttpOnly; Secure");
    expect(t).toContainEqual(["id", "propertyName"]);
    expect(t).toContainEqual(["Path", "keyword"]);
    expect(t).toContainEqual(["/", "string"]);
    expect(t).toContainEqual(["HttpOnly", "keyword"]);
    expect(t).toContainEqual(["Secure", "keyword"]);
  });
  it("colours form bodies like a query string", () => {
    const t = tokens("POST / HTTP/1.1\nA: b\n\nq=1&r=x", "form");
    expect(t.slice(-7)).toEqual([
      ["q", "propertyName"],
      ["=", "punctuation"],
      ["1", "string"],
      ["&", "punctuation"],
      ["r", "propertyName"],
      ["=", "punctuation"],
      ["x", "string"],
    ]);
  });
  it("marks viewer notes in the body as comments", () => {
    const head = "GET / HTTP/1.1\n\n";
    expect(tokens(head + "[binary body: 4 bytes — switch to hex]", "plain").at(-1)?.[1]).toBe(
      "comment",
    );
    expect(tokens(head + "… 10 more bytes not shown", "json").at(-1)?.[1]).toBe("comment");
    expect(tokens(head + "[body unavailable: loading]", "form").at(-1)?.[1]).toBe("comment");
    expect(tokens(head + "[body truncated]", "form").at(-1)?.[1]).toBe("comment");
  });
  it("detects form content type from a raw message", () => {
    expect(
      bodyKindOfRaw("POST / HTTP/1.1\nContent-Type: application/x-www-form-urlencoded\n\na=1"),
    ).toBe("form");
  });
});
