import { describe, expect, it } from "vitest";
import { formatAge } from "./Age";

describe("formatAge", () => {
  it("shows seconds under a minute, then whole minutes", () => {
    expect(formatAge(5_000, 0)).toBe("5s");
    expect(formatAge(59_400, 0)).toBe("59s");
    expect(formatAge(125_000, 0)).toBe("2m");
  });
  it("never goes negative when clocks disagree", () => {
    expect(formatAge(0, 10_000)).toBe("0s");
  });
});
