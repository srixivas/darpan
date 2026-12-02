import { describe, expect, it } from "vitest";
import { MAX_REGEX_CHARS, regexRisk } from "./regex-safety";

describe("regexRisk rejects patterns that can backtrack catastrophically", () => {
  it.each([
    ["^(a|aa)+$", "alternation"],
    ["(a+)+", "nested quantifier"],
    ["(a|a?)+", "alternation"],
    ["((a+))+", "nested quantifier"],
    ["(.*a){10}", "nested quantifier"],
    ["(a*)*", "nested quantifier"],
    ["(a?)+", "nested quantifier"],
    ["(?:a|b)*", "alternation"],
    ["(?<n>x|y){2,}", "alternation"],
    ["([a-z]+\\.)*example\\.com", "nested quantifier"],
    ["(a{2,3})+", "nested quantifier"],
    ["((a|b)c)+", "alternation"],
    ["(?=(a+))+", "nested quantifier"],
    ["(a+?)+?", "nested quantifier"],
    ["(a)\\1+", "backreference"],
    ["(?<n>a)\\k<n>*", "backreference"],
    ["(a)\\1{2}", "backreference"],
  ])("%s (%s)", (pattern, why) => {
    expect(regexRisk(pattern)).toContain(why);
  });

  it("caps the pattern length", () => {
    expect(regexRisk("a".repeat(MAX_REGEX_CHARS))).toBeNull();
    expect(regexRisk("a".repeat(MAX_REGEX_CHARS + 1))).toContain(`${MAX_REGEX_CHARS}`);
  });

  it("is not fooled by escapes or character classes", () => {
    // Escaped parens and brackets are literals, not groups.
    expect(regexRisk("\\(a+\\)+")).toBeNull();
    expect(regexRisk("[(]a+[)]+")).toBeNull();
    // A `)` or `|` inside a class does not close or split a group.
    expect(regexRisk("([)|]a+)+")).toContain("nested quantifier");
    expect(regexRisk("([|])+")).toBeNull();
    expect(regexRisk("(\\|)+")).toBeNull();
    // A class starting with `]` or containing `\]` is one atom.
    expect(regexRisk("([\\]a]+)+")).toContain("nested quantifier");
    expect(regexRisk("[]a+")).toBeNull();
  });
});

describe("regexRisk accepts ordinary patterns", () => {
  it.each([
    "^https://example\\.com/api/",
    "\\.(js|css|png)$",
    "^https://[^/]*example\\.com/",
    "/v[0-9]+/users/\\d+",
    "(foo|bar)",
    "(ab)+",
    "(?:ab){3}",
    "(a|b)?",
    "(a+)?",
    "(a|b){1}",
    "a{2,5}",
    "x{",
    "(a)\\1",
    ".*token=.*",
    "(?<id>\\d+)",
    "[a-z]+(?=/)",
    "",
  ])("%s", (pattern) => {
    expect(regexRisk(pattern)).toBeNull();
  });
});

describe("regexRisk on malformed sources", () => {
  it.each(["(", ")", "[", "\\", "(?<", "(?<n", "\\k<", "a{1,", "((((", "))))", "[^"])(
    "%s returns without throwing",
    (pattern) => {
      expect(() => regexRisk(pattern)).not.toThrow();
    },
  );
});

describe("rejected patterns would really be slow", () => {
  it("every rejected sample is valid JS, so the rejection is about cost, not syntax", () => {
    for (const p of ["^(a|aa)+$", "(a+)+", "(a|a?)+", "((a+))+", "(.*a){10}"]) {
      expect(() => new RegExp(p)).not.toThrow();
    }
  });
});

describe("regexRisk repeat limit", () => {
  it("rejects adjacent repeating quantifiers beyond the limit", () => {
    expect(regexRisk("^a*a*a*a*a*b$", 3)).toContain("more than 3");
    expect(regexRisk("a+b+c+d+", 3)).toContain("more than 3");
    expect(regexRisk("a{2,}b{1,5}c*d+", 3)).toContain("more than 3");
  });

  it("allows up to the limit; optional and exact counts do not repeat", () => {
    expect(regexRisk("a*b*c*", 3)).toBeNull();
    expect(regexRisk("a?b?c?d?e?x{3}y{1}", 3)).toBeNull();
  });

  it("has no repeat limit by default", () => {
    expect(regexRisk("a*a*a*a*a*b")).toBeNull();
  });
});
