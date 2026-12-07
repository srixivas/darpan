import { describe, expect, it, vi } from "vitest";
import { hasProviderAccess, requestProviderAccess, revokeProviderAccess } from "./permissions";
import type { PermissionsApi } from "./permissions";

function fakeApi(grant = true): PermissionsApi & {
  request: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  contains: ReturnType<typeof vi.fn>;
} {
  return {
    request: vi.fn(async () => grant),
    remove: vi.fn(async () => true),
    contains: vi.fn(async () => grant),
  };
}

describe("provider permissions", () => {
  it("requests only the chosen provider origin", async () => {
    const api = fakeApi();
    expect(await requestProviderAccess(api, "gemini")).toEqual({ ok: true });
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith({
      origins: ["https://generativelanguage.googleapis.com/*"],
    });
  });

  it("reports a declined prompt as not granted", async () => {
    const api = fakeApi(false);
    const res = await requestProviderAccess(api, "openai");
    expect(res.ok).toBe(false);
  });

  it("turns a rejected request into an error result", async () => {
    const api = fakeApi();
    api.request.mockRejectedValueOnce(
      new Error("This function must be called during a user gesture"),
    );
    const res = await requestProviderAccess(api, "openai");
    expect(res).toEqual({ ok: false, error: "This function must be called during a user gesture" });
  });

  it("disable removes the provider origin", async () => {
    const api = fakeApi();
    await revokeProviderAccess(api, "anthropic");
    expect(api.remove).toHaveBeenCalledWith({ origins: ["https://api.anthropic.com/*"] });
    expect(api.request).not.toHaveBeenCalled();
  });

  it("disable never throws", async () => {
    const api = fakeApi();
    api.remove.mockRejectedValueOnce(new Error("boom"));
    await expect(revokeProviderAccess(api, "openrouter")).resolves.toBeUndefined();
  });

  it("checks access for one origin", async () => {
    const api = fakeApi();
    expect(await hasProviderAccess(api, "openrouter")).toBe(true);
    expect(api.contains).toHaveBeenCalledWith({ origins: ["https://openrouter.ai/*"] });
  });
});
