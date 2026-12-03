import { describe, expect, it } from "vitest";
import { DETACH_REASONS } from "../../shared/dto";
import { describeSession } from "./attach-state";

describe("describeSession", () => {
  it("explains every detach reason distinctly", () => {
    const texts = DETACH_REASONS.map((reason) => describeSession({ kind: "detached", reason }));
    expect(new Set(texts).size).toBe(DETACH_REASONS.length);
    expect(texts.every((t) => t.startsWith("detached ("))).toBe(true);
  });

  it("names the cause the user can act on", () => {
    expect(describeSession({ kind: "detached", reason: "user-canceled" })).toContain("banner");
    expect(describeSession({ kind: "detached", reason: "devtools" })).toContain("DevTools");
    expect(describeSession({ kind: "detached", reason: "discarded" })).toContain("reattach");
  });

  it("is plain without a reason", () => {
    expect(describeSession({ kind: "detached" })).toBe("detached");
  });
});
