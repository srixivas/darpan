import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CREDENTIAL_RULES } from "../../shared/credentials";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { freshDraft, previewPrompt } from "./llm-dialog-state";

const source = {
  ok: true as const,
  exchanges: [
    {
      request: {
        method: "GET",
        url: "https://example.com/a",
        httpVersion: "HTTP/1.1",
        headers: [{ name: "Authorization", value: "Bearer rawsecret1" }],
        body: { base64: bytesToBase64(utf8Encode("x")) },
      },
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("LLM dialog state", () => {
  it("starts redacted and empty every time", () => {
    expect(freshDraft()).toEqual({ question: "", includeSecrets: false });
  });

  it("does not persist Include secrets or the prompt anywhere", () => {
    const set = vi.fn();
    const storage = { set, get: vi.fn() };
    vi.stubGlobal("chrome", { storage: { local: storage, session: storage, sync: storage } });
    const idb = { open: vi.fn() };
    vi.stubGlobal("indexedDB", idb);
    const ls = { setItem: vi.fn(), getItem: vi.fn() };
    vi.stubGlobal("localStorage", ls);

    const out = previewPrompt(
      source,
      { question: "q", includeSecrets: true },
      DEFAULT_CREDENTIAL_RULES,
    );
    expect(out.text).toContain("rawsecret1");
    expect(set).not.toHaveBeenCalled();
    expect(idb.open).not.toHaveBeenCalled();
    expect(ls.setItem).not.toHaveBeenCalled();
    expect(freshDraft().includeSecrets).toBe(false);
  });

  it("previews the same text for the same draft, redacted by default", () => {
    const rules = DEFAULT_CREDENTIAL_RULES;
    const a = previewPrompt(source, freshDraft(), rules);
    expect(a.text).not.toContain("rawsecret1");
    expect(previewPrompt(source, freshDraft(), rules).text).toBe(a.text);
  });
});
