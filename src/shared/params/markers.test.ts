import { describe, expect, it } from "vitest";
import { detectBadges, hasDoubleEncoded, inferValueType, isJwt, isLikelyBase64 } from "./markers";

describe("markers", () => {
  describe("hasDoubleEncoded", () => {
    it("detects percent-encoded sequences inside decoded values", () => {
      expect(hasDoubleEncoded("%3Cscript%3E")).toBe(true);
      expect(hasDoubleEncoded("a%2fb")).toBe(true);
      expect(hasDoubleEncoded("100%")).toBe(false);
      expect(hasDoubleEncoded("%ZZ")).toBe(false);
      expect(hasDoubleEncoded("plain text")).toBe(false);
    });
  });

  describe("isJwt", () => {
    it("detects valid 3-segment JWTs starting with an eyJ JSON header", () => {
      // {"alg":"HS256","typ":"JWT"}.{"sub":"123"}.sig
      const jwt =
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
      expect(isJwt(jwt)).toBe(true);
      expect(isJwt(`  ${jwt}  `)).toBe(true);
    });

    it("rejects non-JWT dotted strings and invalid eyJ headers", () => {
      expect(isJwt("eyJhbGciOiJIUzI1NiJ9.payload")).toBe(false);
      expect(isJwt("a.b.c.d")).toBe(false);
      expect(isJwt("eyJub3Rqc29u.eyJhIjoxfQ.sig")).toBe(false);
      expect(isJwt("eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.")).toBe(false);
      expect(isJwt("eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.bad+char")).toBe(false);
    });
  });

  describe("isLikelyBase64", () => {
    it("detects padded and unpadded UTF-8 base64 payloads", () => {
      expect(isLikelyBase64("dGVzdA==")).toBe(true); // "test"
      expect(isLikelyBase64("SGVsbG8gd29ybGQ=")).toBe(true); // "Hello world"
      expect(isLikelyBase64("SGVsbG8gd29ybGQ")).toBe(true); // unpadded "Hello world"
      expect(isLikelyBase64("eyJhIjoxfQ")).toBe(true); // unpadded JSON
      expect(isLikelyBase64("AQIDBAU=")).toBe(true); // padded binary base64
    });

    it("rejects ordinary words, numbers, paths, and short tokens", () => {
      expect(isLikelyBase64("password")).toBe(false);
      expect(isLikelyBase64("username")).toBe(false);
      expect(isLikelyBase64("redirect")).toBe(false);
      expect(isLikelyBase64("12345678")).toBe(false);
      expect(isLikelyBase64("deadbeef")).toBe(false);
      expect(isLikelyBase64("abcd")).toBe(false);
      expect(isLikelyBase64("/api/v1/users")).toBe(false);
      expect(isLikelyBase64("ab+cd-ef")).toBe(false);
    });
  });

  describe("detectBadges", () => {
    it("combines markers cleanly without classifying JWTs as base64", () => {
      const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln";
      expect(detectBadges(jwt)).toEqual(["jwt"]);
      expect(detectBadges("SGVsbG8gd29ybGQ=")).toEqual(["base64"]);
      expect(detectBadges("%2e%2e%2fetc%2fpasswd")).toEqual(["double-encoded"]);
      expect(detectBadges("normal")).toEqual([]);
    });

    it("handles >1 MB hostile inputs in linear time", () => {
      const largePlain = "A".repeat(1_200_000);
      const start = Date.now();
      expect(detectBadges(largePlain)).toEqual([]);
      expect(detectBadges(`${"eyJ".padEnd(1_200_000, "a")}.b.c`)).toEqual([]);
      expect(Date.now() - start).toBeLessThan(200);
    });
  });

  describe("inferValueType", () => {
    it("infers primitive types without misclassifying leading-zero strings", () => {
      expect(inferValueType("true")).toBe("boolean");
      expect(inferValueType("false")).toBe("boolean");
      expect(inferValueType("null")).toBe("null");
      expect(inferValueType("0")).toBe("number");
      expect(inferValueType("-42.5")).toBe("number");
      expect(inferValueType("1e5")).toBe("number");
      expect(inferValueType("007")).toBe("string");
      expect(inferValueType("")).toBe("string");
      expect(inferValueType("NaN")).toBe("string");
      expect(inferValueType("hello")).toBe("string");
    });
  });
});
