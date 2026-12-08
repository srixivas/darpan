import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PROVIDER_GROUPS,
  PROVIDER_IDS,
  PROVIDERS,
  getProvider,
  isProviderId,
  isValidModel,
  providersInGroup,
} from "./registry";

const manifest = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../../public/manifest.json"), "utf8"),
) as { optional_host_permissions?: string[] };

describe("registry", () => {
  it("keys every adapter by its own id", () => {
    for (const id of PROVIDER_IDS) expect(PROVIDERS[id].id).toBe(id);
  });

  it("maps each provider to exactly one origin when turned on", () => {
    for (const id of PROVIDER_IDS) {
      const p = PROVIDERS[id];
      expect(p.originsFor(p.base)).toHaveLength(1);
    }
  });

  it("covers exactly the manifest optional host permissions", () => {
    const all = PROVIDER_IDS.flatMap((id) => PROVIDERS[id].origins);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...(manifest.optional_host_permissions ?? [])].sort());
  });

  it("flags only OpenRouter as a third party", () => {
    expect(PROVIDER_IDS.filter((id) => PROVIDERS[id].thirdParty)).toEqual(["openrouter"]);
  });

  it("groups providers as cloud, router and local", () => {
    expect(PROVIDER_GROUPS.map((g) => g.id)).toEqual(["cloud", "router", "local"]);
    expect(providersInGroup("cloud")).toEqual(["anthropic", "openai", "gemini"]);
    expect(providersInGroup("router")).toEqual(["openrouter"]);
    expect(providersInGroup("local")).toEqual(["local"]);
  });

  it("looks providers up safely", () => {
    expect(isProviderId("openai")).toBe(true);
    expect(isProviderId("toString")).toBe(false);
    expect(getProvider("gemini")?.id).toBe("gemini");
    expect(getProvider("nope")).toBeNull();
  });

  it("validates model names", () => {
    expect(isValidModel("gpt-4.1-mini")).toBe(true);
    expect(isValidModel("openrouter/auto")).toBe(true);
    expect(isValidModel("llama3.2:3b")).toBe(true);
    expect(isValidModel("")).toBe(false);
    expect(isValidModel("a b")).toBe(false);
    expect(isValidModel("../x")).toBe(false);
    expect(isValidModel("x".repeat(200))).toBe(false);
  });
});
