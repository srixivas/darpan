import { describe, expect, it } from "vitest";
import { PLACEHOLDER } from "./placeholder";

describe("PLACEHOLDER", () => {
  it("matches the stand-ins the serializer shows", () => {
    expect(PLACEHOLDER.test("[body unavailable: too large]")).toBe(true);
    expect(PLACEHOLDER.test("[binary body: 12 bytes — view as hex]")).toBe(true);
    expect(PLACEHOLDER.test("[binary body: 12 bytes — view as hex]\r\n[body truncated]")).toBe(
      true,
    );
    expect(PLACEHOLDER.test("[binary body: 12 bytes — switch to hex]")).toBe(true);
    expect(PLACEHOLDER.test("[binary body: 12 bytes — switch to hex]\r\n[body truncated]")).toBe(
      true,
    );
  });
  it("does not match real bodies", () => {
    expect(PLACEHOLDER.test("hello")).toBe(false);
    expect(PLACEHOLDER.test("[body unavailable: x] and more")).toBe(false);
    expect(PLACEHOLDER.test("")).toBe(false);
  });
});
