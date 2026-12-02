import { describe, expect, it } from "vitest";
import { agoText, compactCount, latencyText, rateText } from "./format";

describe("format", () => {
  it("compacts counts, including huge and junk ones", () => {
    expect(compactCount(0)).toBe("0");
    expect(compactCount(999)).toBe("999");
    expect(compactCount(1000)).toBe("1k");
    expect(compactCount(1234)).toBe("1.2k");
    expect(compactCount(250_000)).toBe("250k");
    expect(compactCount(3_400_000)).toBe("3.4M");
    expect(compactCount(5e12)).toBe("5000B");
    expect(compactCount(NaN)).toBe("0");
    expect(compactCount(-3)).toBe("0");
  });
  it("formats rates", () => {
    expect(rateText(0)).toBe("0");
    expect(rateText(0.44)).toBe("0.4");
    expect(rateText(152.4)).toBe("152");
    expect(rateText(NaN)).toBe("0");
  });
  it("formats ages and treats the future as just now", () => {
    const now = 1_000_000_000;
    expect(agoText(now + 5000, now)).toBe("just now");
    expect(agoText(now - 12_000, now)).toBe("12s ago");
    expect(agoText(now - 125_000, now)).toBe("2m ago");
    expect(agoText(now - 7_300_000, now)).toBe("2h ago");
    expect(agoText(now - 200_000_000, now)).toBe("2d ago");
  });
  it("formats latency", () => {
    expect(latencyText(null)).toBe("n/a");
    expect(latencyText(45)).toBe("45 ms");
    expect(latencyText(1500)).toBe("1.5 s");
  });
});
