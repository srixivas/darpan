import { describe, expect, it } from "vitest";
import { LOCAL_PRESETS, isValidLocalBaseUrl, local, normalizeLocalBaseUrl } from "./local";
import { INPUT, decode, texts } from "./test-helpers";

describe("isValidLocalBaseUrl", () => {
  it("accepts localhost and 127.0.0.1 with a port", () => {
    for (const url of [
      "http://localhost:11434/v1",
      "http://127.0.0.1:1234/v1",
      "http://localhost:8080",
      "http://localhost/v1",
      "http://127.0.0.1:80/v1",
    ]) {
      expect(isValidLocalBaseUrl(url)).toBe(true);
    }
  });
  it("rejects any other host, scheme, credentials, query or port 0", () => {
    for (const url of [
      "http://example.com:11434/v1",
      "http://localhost.example.com:1234/v1",
      "http://127.0.0.2:1234/v1",
      "http://0.0.0.0:1234/v1",
      "http://[::1]:1234/v1",
      "http://localhost:0/v1",
      "http://127.0.0.1:00/v1",
      "https://localhost:1234/v1",
      "ftp://localhost:21",
      "http://user:pw@localhost:1234/v1",
      "http://localhost:1234@example.com/v1",
      "http://localhost:1234/v1?x=1",
      "http://localhost:1234/v1#x",
      "not a url",
      "",
    ]) {
      expect(isValidLocalBaseUrl(url)).toBe(false);
    }
  });
  it("normalises a trailing slash", () => {
    expect(normalizeLocalBaseUrl(" http://localhost:1234/v1/ ")).toBe("http://localhost:1234/v1");
  });
  it("ships only valid presets", () => {
    for (const p of LOCAL_PRESETS) expect(isValidLocalBaseUrl(p.url)).toBe(true);
    expect(local.base).toBe("http://localhost:11434/v1");
  });
});

describe("local adapter", () => {
  it("requests only the host the base URL points at", () => {
    expect(local.originsFor("http://localhost:11434/v1")).toEqual(["http://localhost/*"]);
    expect(local.originsFor("http://127.0.0.1:1234/v1")).toEqual(["http://127.0.0.1/*"]);
    expect(local.originsFor("http://example.com:1/v1")).toEqual([]);
    expect(local.origins).toEqual(["http://localhost/*", "http://127.0.0.1/*"]);
  });
  it("is a local, first-party provider whose key is optional", () => {
    expect(local.group).toBe("local");
    expect(local.thirdParty).toBe(false);
    expect(local.tokenOptional).toBe(true);
  });
  it("posts OpenAI-compatible chat requests under the base URL", () => {
    const req = local.buildRequest({ ...INPUT, base: "http://localhost:1234/v1", token: "" });
    expect(req.url).toBe("http://localhost:1234/v1/chat/completions");
    expect(req.headers).not.toHaveProperty("authorization");
    expect(JSON.parse(req.body).max_tokens).toBe(100);
    expect(texts(decode(local, ['data: {"choices":[{"delta":{"content":"hi"}}]}\n\n']))).toBe("hi");
  });
});
