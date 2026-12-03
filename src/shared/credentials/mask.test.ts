import { describe, expect, it } from "vitest";
import { maskSecret } from "./mask";

describe("maskSecret", () => {
  it("returns empty string for empty input", () => {
    expect(maskSecret("")).toBe("");
  });

  it("masks 1 to 6 char values with bullets", () => {
    expect(maskSecret("a")).toBe("•");
    expect(maskSecret("ab")).toBe("••");
    expect(maskSecret("abcd")).toBe("••••");
    expect(maskSecret("abcdef")).toBe("••••••");
  });

  it("masks 7 to 11 char values with first1…last1", () => {
    expect(maskSecret("abcdefg")).toBe("a…g");
    expect(maskSecret("12345678901")).toBe("1…1");
  });

  it("masks >= 12 char values with first2…last2", () => {
    expect(maskSecret("123456789012")).toBe("12…12");
    expect(maskSecret("supersecretvalue")).toBe("su…ue");
  });

  it("preserves Bearer, Basic, and Digest scheme prefixes with space or tab", () => {
    expect(maskSecret("Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig9xQ")).toBe("Bearer ey…xQ");
    expect(maskSecret("Basic dXNlcjpwYXNz")).toBe("Basic dX…Nz");
    expect(maskSecret("Digest username=alice")).toBe("Digest us…ce");
    expect(maskSecret("bearer abcd")).toBe("bearer ••••");
    expect(maskSecret("Bearer   abcdef")).toBe("Bearer ••••••");
    expect(maskSecret("Bearer   abcdefg")).toBe("Bearer a…g");
    expect(maskSecret("Bearer\t123456789012")).toBe("Bearer 12…12");
    expect(maskSecret("Basic\tdXNlcjpwYXNz")).toBe("Basic dX…Nz");
  });

  it("handles surrogate pairs safely by code point", () => {
    expect(maskSecret("🔑🔒🔓🗝🔐🛡")).toBe("••••••");
    expect(maskSecret("🔑🔒🔓🗝🔐🛡A")).toBe("🔑…A");
    expect(maskSecret("🔑🔒12345678🗝🔐")).toBe("🔑🔒…🗝🔐");
  });
});
