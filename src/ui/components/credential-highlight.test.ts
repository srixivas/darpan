import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { DEFAULT_CREDENTIAL_RULES, detectCredentials } from "../../shared/credentials";
import {
  computeCredentialHighlights,
  mapHighlights,
  MAX_HIGHLIGHT_CHARS,
} from "./credential-highlight";
import { filterCredentialMatches, sourceBadgeLabel, toggleRevealedId } from "./credentials-helpers";

describe("computeCredentialHighlights", () => {
  it("computes clamped LF spans, gutter lines, and tooltips for request credentials", () => {
    const raw =
      "GET /items?token=querytok123 HTTP/1.1\r\n" +
      "Host: example.com\r\n" +
      "Authorization: Bearer tok_abc123\r\n" +
      "Cookie: sid=sess_xyz\r\n\r\n";

    const docText = raw.replace(/\r\n/g, "\n");
    const result = computeCredentialHighlights(
      docText,
      docText.length,
      "request",
      DEFAULT_CREDENTIAL_RULES,
    );

    expect(result.matches.length).toBeGreaterThanOrEqual(3);
    expect(result.gutterLines).toEqual([1, 3, 4]);
    expect(result.decorations.size).toBe(result.matches.length);
    for (const m of result.matches) {
      expect(m.from).toBeGreaterThanOrEqual(0);
      expect(m.to).toBeLessThanOrEqual(docText.length);
      expect(m.from).toBeLessThan(m.to);
      expect(m.tooltip.length).toBeGreaterThan(0);
    }
  });

  it("clamps spans safely when docLength is smaller than text length", () => {
    const text = "GET / HTTP/1.1\nAuthorization: Bearer secret_token_value\n\n";
    const result = computeCredentialHighlights(text, 10, "request", DEFAULT_CREDENTIAL_RULES);
    expect(result.matches).toEqual([]);
  });

  it("respects custom extraHeaders and excludedHeaders", () => {
    const text = "GET / HTTP/1.1\nX-Custom-Key: my_secret_val\nAuthorization: Bearer abc\n\n";
    const result = computeCredentialHighlights(text, text.length, "request", {
      extraHeaders: ["x-custom-key"],
      excludedHeaders: ["authorization"],
      extraParams: [],
      excludedParams: [],
    });
    expect(result.gutterLines).toEqual([2]);
    expect(result.matches).toHaveLength(1);
    expect(text.slice(result.matches[0]?.from, result.matches[0]?.to)).toBe("my_secret_val");
  });

  it("maps CRLF raw text spans and gutter lines into LF coordinates in one pass", () => {
    const raw =
      "GET /items HTTP/1.1\r\n" +
      "Host: example.com\r\n" +
      "Authorization: Bearer tok_crlf\r\n\r\n";
    const lfDoc = raw.replace(/\r\n/g, "\n");
    const result = computeCredentialHighlights(
      raw,
      lfDoc.length,
      "request",
      DEFAULT_CREDENTIAL_RULES,
    );
    expect(result.gutterLines).toEqual([3]);
    expect(result.matches).toHaveLength(1);
    expect(lfDoc.slice(result.matches[0]?.from, result.matches[0]?.to)).toBe("Bearer tok_crlf");
  });

  it("skips highlighting when docText exceeds MAX_HIGHLIGHT_CHARS", () => {
    const huge = `GET / HTTP/1.1\nAuthorization: Bearer secret_123\n\n${"a".repeat(MAX_HIGHLIGHT_CHARS + 1)}`;
    const result = computeCredentialHighlights(
      huge,
      huge.length,
      "request",
      DEFAULT_CREDENTIAL_RULES,
    );
    expect(result.matches).toEqual([]);
    expect(result.gutterLines).toEqual([]);
    expect(result.decorations.size).toBe(0);
  });
});

describe("credentials-helpers", () => {
  it("filters matches by name, source, or details", () => {
    const raw = "GET / HTTP/1.1\r\nCookie: sid=sess_123\r\nX-Api-Key: key_456\r\n\r\n";
    const matches = detectCredentials(raw, { direction: "request" });
    expect(filterCredentialMatches(matches, "")).toHaveLength(2);
    expect(filterCredentialMatches(matches, "cookie")).toHaveLength(1);
    expect(filterCredentialMatches(matches, "x-api-key")).toHaveLength(1);
    expect(filterCredentialMatches(matches, "nonexistent")).toHaveLength(0);
  });

  it("formats source badge labels and toggles revealed ids", () => {
    expect(sourceBadgeLabel("set-cookie")).toBe("Set-Cookie");
    expect(sourceBadgeLabel("json")).toBe("JSON");

    const s1 = toggleRevealedId(new Set(), "a");
    expect(s1.has("a")).toBe(true);
    const s2 = toggleRevealedId(s1, "a");
    expect(s2.has("a")).toBe(false);
  });
});

describe("mapHighlights", () => {
  const text = "GET / HTTP/1.1\nHost: example.com\nAuthorization: Bearer tok_abc123\n\n";
  const state = EditorState.create({ doc: text });
  const base = computeCredentialHighlights(text, text.length, "request", DEFAULT_CREDENTIAL_RULES);
  const first = base.matches[0] ?? { from: 0, to: 0, tooltip: "" };

  it("moves a highlight that an earlier edit did not touch", () => {
    const tr = state.update({ changes: { from: 0, insert: "XX" } });
    const mapped = mapHighlights(base, tr.changes, tr.state.doc);
    expect(mapped.matches).toHaveLength(base.matches.length);
    const moved = mapped.matches[0] ?? { from: 0, to: 0, tooltip: "" };
    expect(tr.state.doc.sliceString(moved.from, moved.to)).toBe(text.slice(first.from, first.to));
  });

  it("drops a highlight the edit changed until detection reruns", () => {
    const secret = first;
    const tr = state.update({
      changes: { from: secret.from + 1, to: secret.from + 2, insert: "Z" },
    });
    const mapped = mapHighlights(base, tr.changes, tr.state.doc);
    expect(mapped.matches).toHaveLength(base.matches.length - 1);
  });

  it("keeps the gutter lines in step with the surviving highlights", () => {
    const tr = state.update({ changes: { from: 0, insert: "\n" } });
    const mapped = mapHighlights(base, tr.changes, tr.state.doc);
    expect(mapped.gutterLines).toEqual(base.gutterLines.map((n) => n + 1));
  });

  it("is a no-op when there is nothing highlighted", () => {
    const empty = computeCredentialHighlights(
      "GET / HTTP/1.1\n\n",
      16,
      "request",
      DEFAULT_CREDENTIAL_RULES,
    );
    const tr = state.update({ changes: { from: 0, insert: "x" } });
    expect(mapHighlights(empty, tr.changes, tr.state.doc)).toBe(empty);
  });
});
