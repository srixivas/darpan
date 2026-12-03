import { describe, expect, it } from "vitest";
import { ACK_STORAGE_KEY, CURRENT_ACK_VERSION, needsAck, normalizeAck } from "./ack";

describe("responsible-use ack", () => {
  it("exports expected constants", () => {
    expect(CURRENT_ACK_VERSION).toBe(1);
    expect(ACK_STORAGE_KEY).toBe("darpan.responsibleUseAck");
  });

  describe("normalizeAck", () => {
    it("returns normalized ack and drops extra fields", () => {
      const raw = { ackVersion: 1, ackedAt: 1700000000000, extra: "ignore-me", nested: { a: 1 } };
      expect(normalizeAck(raw)).toEqual({ ackVersion: 1, ackedAt: 1700000000000 });
    });

    it("accepts version 0 and timestamp 0", () => {
      expect(normalizeAck({ ackVersion: 0, ackedAt: 0 })).toEqual({ ackVersion: 0, ackedAt: 0 });
    });

    it("rejects non-objects and arrays", () => {
      for (const bad of [undefined, null, "ack", 1, true, [], [{ ackVersion: 1, ackedAt: 1 }]]) {
        expect(normalizeAck(bad)).toBeUndefined();
      }
    });

    it("rejects malformed or invalid ackVersion", () => {
      for (const ackVersion of [
        undefined,
        null,
        "1",
        1.5,
        -1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]) {
        expect(normalizeAck({ ackVersion, ackedAt: 100 })).toBeUndefined();
      }
    });

    it("rejects malformed or invalid ackedAt", () => {
      for (const ackedAt of [undefined, null, "100", -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(normalizeAck({ ackVersion: 1, ackedAt })).toBeUndefined();
      }
    });
  });

  describe("needsAck", () => {
    it("returns true when missing or malformed", () => {
      expect(needsAck(undefined)).toBe(true);
      expect(needsAck(null)).toBe(true);
      expect(needsAck({})).toBe(true);
      expect(needsAck("1")).toBe(true);
      expect(needsAck({ ackVersion: 1.5, ackedAt: 100 })).toBe(true);
      expect(needsAck({ ackVersion: -1, ackedAt: 100 })).toBe(true);
    });

    it("returns true when stored version is below currentVersion", () => {
      expect(needsAck({ ackVersion: 0, ackedAt: 100 })).toBe(true);
      expect(needsAck({ ackVersion: 1, ackedAt: 100 }, 2)).toBe(true);
    });

    it("returns false when stored version is >= currentVersion", () => {
      expect(needsAck({ ackVersion: 1, ackedAt: 100 })).toBe(false);
      expect(needsAck({ ackVersion: 2, ackedAt: 100 }, 1)).toBe(false);
    });
  });
});
