import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE } from "./scope";
import { isScope, MAX_RULE_PATTERN, MAX_RULES, RESOURCE_TYPES } from "./scope-guard";

const rule = (pattern: string, regex = false) => ({ pattern, regex });

describe("isScope", () => {
  it.each([
    DEFAULT_SCOPE,
    {
      include: [rule("example.com"), rule("^https://api\\.", true)],
      exclude: [rule("/static/")],
      methods: ["GET", "POST", "M-SEARCH"],
      resourceTypes: ["XHR", "Fetch", "Document"],
      skipNoise: false,
    },
    { ...DEFAULT_SCOPE, include: Array.from({ length: MAX_RULES }, () => rule("a")) },
    { ...DEFAULT_SCOPE, include: [rule("a".repeat(MAX_RULE_PATTERN))] },
    { ...DEFAULT_SCOPE, resourceTypes: [...RESOURCE_TYPES] },
  ])("accepts a valid scope %#", (s) => expect(isScope(s)).toBe(true));

  it.each([
    ["null", null],
    ["array", []],
    ["missing key", { include: [], exclude: [], methods: [], resourceTypes: [] }],
    ["unknown key", { ...DEFAULT_SCOPE, extra: 1 }],
    ["include not array", { ...DEFAULT_SCOPE, include: "x" }],
    ["rule not object", { ...DEFAULT_SCOPE, include: ["x"] }],
    ["rule without regex", { ...DEFAULT_SCOPE, include: [{ pattern: "x" }] }],
    ["rule with extra key", { ...DEFAULT_SCOPE, include: [{ pattern: "x", regex: false, y: 1 }] }],
    ["rule pattern not string", { ...DEFAULT_SCOPE, exclude: [{ pattern: 1, regex: false }] }],
    ["rule regex not boolean", { ...DEFAULT_SCOPE, exclude: [{ pattern: "x", regex: "no" }] }],
    ["pattern too long", { ...DEFAULT_SCOPE, include: [rule("a".repeat(MAX_RULE_PATTERN + 1))] }],
    [
      "too many rules",
      { ...DEFAULT_SCOPE, exclude: Array.from({ length: MAX_RULES + 1 }, () => rule("a")) },
    ],
    ["invalid regex", { ...DEFAULT_SCOPE, include: [rule("(", true)] }],
    ["slow regex", { ...DEFAULT_SCOPE, include: [rule("(a+)+$", true)] }],
    ["method not a token", { ...DEFAULT_SCOPE, methods: ["GE T"] }],
    ["method lower-case", { ...DEFAULT_SCOPE, methods: ["get"] }],
    ["method empty", { ...DEFAULT_SCOPE, methods: [""] }],
    ["method not string", { ...DEFAULT_SCOPE, methods: [1] }],
    ["unknown resource type", { ...DEFAULT_SCOPE, resourceTypes: ["Banana"] }],
    ["resource type case", { ...DEFAULT_SCOPE, resourceTypes: ["xhr"] }],
    ["skipNoise not boolean", { ...DEFAULT_SCOPE, skipNoise: "yes" }],
  ])("rejects %s", (_name, s) => expect(isScope(s)).toBe(false));

  it("does not treat a regex-looking substring rule as a regex", () => {
    expect(isScope({ ...DEFAULT_SCOPE, include: [rule("(", false)] })).toBe(true);
  });
});
