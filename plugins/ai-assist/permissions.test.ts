import { describe, expect, it, vi } from "vitest";
import { hasAccess, requestAccess, revokeAccess, type PermissionsApi } from "./permissions";

function fakeApi(grant = true) {
  return {
    request: vi.fn<PermissionsApi["request"]>(async () => grant),
    remove: vi.fn<PermissionsApi["remove"]>(async () => true),
    contains: vi.fn<PermissionsApi["contains"]>(async () => grant),
  };
}

describe("permissions", () => {
  it("requests exactly the given origins", async () => {
    const api = fakeApi();
    expect(await requestAccess(api, ["https://api.openai.com/*"])).toEqual({ ok: true });
    expect(api.request).toHaveBeenCalledWith({ origins: ["https://api.openai.com/*"] });
  });

  it("requests nothing for an empty list", async () => {
    const api = fakeApi();
    expect((await requestAccess(api, [])).ok).toBe(false);
    expect(api.request).not.toHaveBeenCalled();
    expect(await hasAccess(api, [])).toBe(false);
  });

  it("reports a declined prompt and a rejected request", async () => {
    expect((await requestAccess(fakeApi(false), ["https://openrouter.ai/*"])).ok).toBe(false);
    const api = fakeApi();
    api.request.mockRejectedValueOnce(
      new Error("This function must be called during a user gesture"),
    );
    expect(await requestAccess(api, ["https://openrouter.ai/*"])).toEqual({
      ok: false,
      error: "This function must be called during a user gesture",
    });
  });

  it("revoke removes the origins and never throws", async () => {
    const api = fakeApi();
    await revokeAccess(api, ["http://localhost/*"]);
    expect(api.remove).toHaveBeenCalledWith({ origins: ["http://localhost/*"] });
    api.remove.mockRejectedValueOnce(new Error("boom"));
    await expect(revokeAccess(api, ["http://localhost/*"])).resolves.toBeUndefined();
  });
});
