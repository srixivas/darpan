import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PROVIDER_IDS,
  PROVIDERS,
  buildProviderRequest,
  isProviderId,
  isValidModel,
  providerOrigin,
} from "./providers";

const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../public/manifest.json"), "utf8"),
) as { optional_host_permissions?: string[] };

describe("providers", () => {
  it("maps each provider to exactly one https origin pattern", () => {
    const origins = PROVIDER_IDS.map((id) => providerOrigin(id));
    expect(new Set(origins).size).toBe(PROVIDER_IDS.length);
    for (const o of origins) expect(o).toMatch(/^https:\/\/[a-z.]+\/\*$/);
  });

  it("matches the manifest optional host permissions exactly", () => {
    expect([...(manifest.optional_host_permissions ?? [])].sort()).toEqual(
      PROVIDER_IDS.map((id) => providerOrigin(id)).sort(),
    );
  });

  it("flags only OpenRouter as a third party", () => {
    const third = PROVIDER_IDS.filter((id) => PROVIDERS[id].thirdParty);
    expect(third).toEqual(["openrouter"]);
  });

  it("recognises provider ids and rejects others", () => {
    expect(isProviderId("openai")).toBe(true);
    expect(isProviderId("example")).toBe(false);
    expect(isProviderId(undefined)).toBe(false);
  });

  it("validates model names", () => {
    expect(isValidModel("gpt-4.1-mini")).toBe(true);
    expect(isValidModel("openrouter/auto")).toBe(true);
    expect(isValidModel("")).toBe(false);
    expect(isValidModel("a b")).toBe(false);
    expect(isValidModel("../x")).toBe(false);
    expect(isValidModel("x".repeat(200))).toBe(false);
  });
});

describe("buildProviderRequest", () => {
  const base = { prompt: "hello", model: "m-1", maxOutputTokens: 100, token: "tok-123" };

  it("sends every request only to the provider origin and never puts the token in the URL", () => {
    for (const id of PROVIDER_IDS) {
      const req = buildProviderRequest(id, base);
      const origin = providerOrigin(id).replace(/\/\*$/, "");
      expect(req.url.startsWith(`${origin}/`)).toBe(true);
      expect(req.url).not.toContain("tok-123");
      expect(req.body).toContain("hello");
      expect(req.body).not.toContain("tok-123");
      expect(Object.values(req.headers).join(" ")).toContain("tok-123");
    }
  });

  it("caps output tokens in every provider body", () => {
    expect(JSON.parse(buildProviderRequest("anthropic", base).body).max_tokens).toBe(100);
    expect(JSON.parse(buildProviderRequest("openai", base).body).max_completion_tokens).toBe(100);
    expect(JSON.parse(buildProviderRequest("openrouter", base).body).max_tokens).toBe(100);
    expect(
      JSON.parse(buildProviderRequest("gemini", base).body).generationConfig.maxOutputTokens,
    ).toBe(100);
  });

  it("requests streaming from every provider", () => {
    expect(JSON.parse(buildProviderRequest("anthropic", base).body).stream).toBe(true);
    expect(JSON.parse(buildProviderRequest("openai", base).body).stream).toBe(true);
    expect(buildProviderRequest("gemini", base).url).toContain(":streamGenerateContent?alt=sse");
  });

  it("uses an override base only when one is given", () => {
    const req = buildProviderRequest("openai", { ...base, baseOverride: "http://127.0.0.1:9" });
    expect(req.url).toBe("http://127.0.0.1:9/v1/chat/completions");
  });

  it("encodes the model in the Gemini path", () => {
    const req = buildProviderRequest("gemini", { ...base, model: "gemini-x:1" });
    expect(req.url).toContain("/models/gemini-x%3A1:streamGenerateContent");
  });
});
