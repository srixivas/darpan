import { describe, expect, it } from "vitest";
import { encodeUrlParam, safePercentDecode } from "./percent-codec";

describe("percent-codec", () => {
  it("decodes UTF-8 multi-byte sequences and + while keeping malformed % literal", () => {
    expect(safePercentDecode("hello+world%21")).toBe("hello world!");
    expect(safePercentDecode("hello+world%21", false)).toBe("hello+world!");
    expect(safePercentDecode("%E2%9C%93+%C3%A9")).toBe("✓ é");
    expect(safePercentDecode("100%25+%ZZ%2%E0%A4")).toBe("100% %ZZ%2%E0%A4");
    expect(safePercentDecode("%C3%A9%FF%F0%9F%98%80")).toBe("é%FF😀");
  });

  it("encodes form vs percent spaces and punctuation cleanly", () => {
    expect(encodeUrlParam("a b+c&d=e!", "percent")).toBe("a%20b%2Bc%26d%3De!");
    expect(encodeUrlParam("a b+c&d=e!", "form")).toBe("a+b%2Bc%26d%3De%21");
  });

  it("handles lone surrogates without throwing URIError", () => {
    const lone = "ab\uD800cd";
    const encoded = encodeUrlParam(lone, "percent");
    expect(encoded).toContain("ab");
    expect(encoded).toContain("cd");
  });
});
