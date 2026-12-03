import { describe, expect, it } from "vitest";
import { isLazyBodyReason } from "./lazy-body";

describe("isLazyBodyReason", () => {
  it("accepts the reasons a body can be fetched again for", () => {
    expect(isLazyBodyReason("not loaded")).toBe(true);
    expect(isLazyBodyReason("evicted")).toBe(true);
  });
  it("rejects final reasons, errors and absence", () => {
    for (const r of ["too large", "detached", "No resource with given identifier", "", undefined]) {
      expect(isLazyBodyReason(r)).toBe(false);
    }
  });
});
