import { describe, expect, it } from "vitest";
import { FOCUS_MAX_AGE_MS, parseFocusRequest } from "./focus-entry";

describe("parseFocusRequest", () => {
  it("accepts a fresh request", () => expect(parseFocusRequest({ id: 7, at: 1000 }, 1500)).toBe(7));
  it("ignores a stale request", () =>
    expect(parseFocusRequest({ id: 7, at: 1000 }, 1000 + FOCUS_MAX_AGE_MS + 1)).toBeNull());
  it("ignores a request from the future", () =>
    expect(parseFocusRequest({ id: 7, at: 5000 }, 1000)).toBeNull());
  it("rejects malformed values", () => {
    for (const v of [
      undefined,
      null,
      3,
      "x",
      {},
      { id: "1", at: 1 },
      { id: 1.5, at: 1 },
      { id: 1 },
    ])
      expect(parseFocusRequest(v, 1)).toBeNull();
  });
});
