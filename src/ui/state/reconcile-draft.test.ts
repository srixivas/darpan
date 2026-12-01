import { describe, expect, it } from "vitest";
import { reconcileDraft } from "./reconcile-draft";

const multipart =
  "POST /u HTTP/1.1\r\nHost: example.com\r\n\r\n--b\r\nContent-Disposition: x\r\n\r\ndata\r\n--b--\r\n";

describe("reconcileDraft", () => {
  it("is not an edit when only line endings differ", () => {
    const r = reconcileDraft(multipart, multipart.replace(/\r\n/g, "\n"));
    expect(r).toEqual({ text: multipart, edited: false });
  });
  it("keeps a CRLF body byte-exact across a header edit", () => {
    const lf = multipart
      .replace(/\r\n/g, "\n")
      .replace("Host: example.com", "Host: example.com\nX-A: 1");
    const r = reconcileDraft(multipart, lf);
    expect(r.edited).toBe(true);
    expect(r.text).toBe(multipart.replace("Host: example.com", "Host: example.com\r\nX-A: 1"));
  });
  it("takes an edited body as typed", () => {
    const r = reconcileDraft(
      "POST / HTTP/1.1\r\nA: b\r\n\r\nold",
      "POST / HTTP/1.1\nA: b\n\nnew\nline",
    );
    expect(r).toEqual({ text: "POST / HTTP/1.1\r\nA: b\r\n\r\nnew\nline", edited: true });
  });
  it("handles an empty body", () => {
    const raw = "GET / HTTP/1.1\r\nA: b\r\n\r\n";
    expect(reconcileDraft(raw, "GET / HTTP/1.1\nA: b\n\n").edited).toBe(false);
    expect(reconcileDraft(raw, "GET / HTTP/1.1\nA: c\n\n").text).toBe(
      "GET / HTTP/1.1\r\nA: c\r\n\r\n",
    );
  });
  it("handles text with no blank line", () => {
    const raw = "GET / HTTP/1.1\r\nA: b";
    expect(reconcileDraft(raw, "GET / HTTP/1.1\nA: b")).toEqual({ text: raw, edited: false });
    expect(reconcileDraft(raw, "GET / HTTP/1.1\nA: b\n\n").edited).toBe(true);
  });

  it("keeps CRLF line breaks in an edited CRLF body", () => {
    const raw = "POST / HTTP/1.1\r\nA: b\r\n\r\n--b\r\nx\r\n--b--\r\n";
    const r = reconcileDraft(raw, "POST / HTTP/1.1\nA: b\n\n--b\nxy\n--b--\n");
    expect(r.text).toBe("POST / HTTP/1.1\r\nA: b\r\n\r\n--b\r\nxy\r\n--b--\r\n");
  });
  it("does not convert a body that mixes line breaks", () => {
    const r = reconcileDraft("POST / HTTP/1.1\r\n\r\na\nb\r\nc", "POST / HTTP/1.1\n\na\nb\nc!");
    expect(r.text.endsWith("a\nb\nc!")).toBe(true);
  });
});
