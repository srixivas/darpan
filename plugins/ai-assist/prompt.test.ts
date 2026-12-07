import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../../src/shared/http/bytes";
import type { LlmExchange } from "../../src/shared/llm";
import {
  MAX_EXCHANGES,
  MAX_OUTPUT_TOKENS,
  PROMPT_BYTE_CAP,
  QUESTION_CHAR_CAP,
  buildAiPrompt,
} from "./prompt";

const text = (s: string) => ({ base64: bytesToBase64(utf8Encode(s)) });

function exchange(body = '{"user":"bob","password":"hunter2"}'): LlmExchange {
  return {
    request: {
      method: "POST",
      url: "https://example.com/api/login?access_token=qtok999",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Authorization", value: "Bearer abc.def.ghi" },
        { name: "Cookie", value: "sid=cookieval123" },
        { name: "Content-Type", value: "application/json" },
      ],
      body: text(body),
    },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Set-Cookie", value: "sid=newsess456; HttpOnly" }],
      body: text('{"access_token":"respTok789"}'),
    },
    tabTitle: "Inbox of someone",
  };
}

describe("buildAiPrompt", () => {
  it("always redacts secrets", () => {
    const res = buildAiPrompt({ exchanges: [exchange()], question: "Explain this" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const secret of [
      "abc.def.ghi",
      "cookieval123",
      "hunter2",
      "qtok999",
      "respTok789",
      "newsess456",
    ]) {
      expect(res.text).not.toContain(secret);
    }
    expect(res.text).not.toContain("Inbox of someone");
    expect(res.text).toContain("<secret-");
    expect(res.secretCount).toBeGreaterThan(0);
  });

  it("reports size and caps for the preview", () => {
    const res = buildAiPrompt({ exchanges: [exchange()], question: "q" });
    if (!res.ok) throw new Error(res.error);
    expect(res.bytes).toBe(new TextEncoder().encode(res.text).length);
    expect(res.byteCap).toBe(PROMPT_BYTE_CAP);
    expect(res.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
  });

  it("refuses an empty selection", () => {
    expect(buildAiPrompt({ exchanges: [], question: "q" })).toEqual({
      ok: false,
      error: "Select at least one request",
    });
  });

  it("refuses too many exchanges", () => {
    const many = Array.from({ length: MAX_EXCHANGES + 1 }, () => exchange());
    const res = buildAiPrompt({ exchanges: many, question: "q" });
    expect(res.ok).toBe(false);
  });

  it("refuses an empty or over-cap question", () => {
    expect(buildAiPrompt({ exchanges: [exchange()], question: "  " }).ok).toBe(false);
    const long = "x".repeat(QUESTION_CHAR_CAP + 1);
    const res = buildAiPrompt({ exchanges: [exchange()], question: long });
    expect(res.ok).toBe(false);
  });

  it("refuses a prompt over the byte cap", () => {
    // Three-byte characters fill the byte cap before the character cap truncates them.
    const note = Array(3_000).fill("\u4e2d\u6587\u5b57").join(" ");
    const big = Array.from({ length: 5 }, () => exchange(JSON.stringify({ note })));
    const res = buildAiPrompt({ exchanges: big, question: "q" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/exceeds/);
  });

  it("truncates huge single-byte bodies to the character cap and states it", () => {
    const many = Array.from({ length: 10 }, () =>
      exchange(JSON.stringify({ note: "a".repeat(8_000) })),
    );
    const res = buildAiPrompt({ exchanges: many, question: "q" });
    if (!res.ok) throw new Error(res.error);
    expect(res.bytes).toBeLessThanOrEqual(PROMPT_BYTE_CAP);
    expect(res.truncated.length).toBeGreaterThan(0);
  });
});
