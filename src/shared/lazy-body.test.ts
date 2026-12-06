import { describe, expect, it } from "vitest";
import {
  HARD_MAX_BODY_BYTES,
  isLazyBodyReason,
  onDemandBody,
  SIZE_UNKNOWN_REASON,
  tooLargeReason,
} from "./lazy-body";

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
  it("leaves the on-demand reasons to an explicit request", () => {
    expect(isLazyBodyReason(SIZE_UNKNOWN_REASON)).toBe(false);
    expect(isLazyBodyReason(tooLargeReason(11))).toBe(false);
  });
});

describe("onDemandBody", () => {
  it("recognizes an unknown decoded size", () => {
    expect(onDemandBody(SIZE_UNKNOWN_REASON)).toEqual({ kind: "unknown" });
  });
  it("reads the real decoded size of a body over the cap", () => {
    expect(onDemandBody(tooLargeReason(11_534_336))).toEqual({
      kind: "large",
      bytes: 11_534_336,
      loadable: true,
    });
  });
  it("marks a body past the hard max as not loadable", () => {
    expect(onDemandBody(tooLargeReason(HARD_MAX_BODY_BYTES + 1))).toMatchObject({
      loadable: false,
    });
    expect(onDemandBody(tooLargeReason(HARD_MAX_BODY_BYTES))).toMatchObject({ loadable: true });
  });
  it("ignores every other reason, including the old size-less one", () => {
    for (const r of ["too large", "not loaded", "detached", "too large (x bytes)", "", undefined]) {
      expect(onDemandBody(r)).toBeUndefined();
    }
  });
});
