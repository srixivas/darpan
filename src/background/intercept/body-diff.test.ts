import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { changedBody } from "./body-diff";

const body = (s: string) => ({ base64: bytesToBase64(utf8Encode(s)) });

describe("changedBody", () => {
  it("returns new bytes for a real edit", () => {
    expect(changedBody(body("a"), utf8Encode("a"), body("b"))).toEqual(utf8Encode("b"));
  });

  it("treats the original bytes or the shown text as unchanged", () => {
    expect(changedBody(body("a"), utf8Encode("a"), body("a"))).toBeNull();
    const unavailable = { base64: "", unavailable: "x" };
    expect(
      changedBody(unavailable, utf8Encode("[body unavailable: x]"), body("[body unavailable: x]")),
    ).toBeNull();
  });

  it.each([
    "[body unavailable: loading]",
    "[binary body: 12 bytes — view as hex]",
    "[body unavailable: too large to edit (5 bytes)]\r\n[body truncated]",
  ])("never sends a stale placeholder %j as a body", (text) => {
    expect(changedBody(body("real"), utf8Encode("real"), body(text))).toBeNull();
  });
});
