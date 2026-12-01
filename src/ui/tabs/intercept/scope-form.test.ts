import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE } from "../../../shared/filter/scope";
import { buildScope, scopeToForm, validateForm } from "./scope-form";

describe("scope form", () => {
  it("round-trips the default scope", () => {
    expect(buildScope(scopeToForm(DEFAULT_SCOPE))).toEqual(DEFAULT_SCOPE);
  });
  it("turns non-empty lines into rules and upper-cases nothing else", () => {
    const form = {
      ...scopeToForm(DEFAULT_SCOPE),
      includeText: "api\n\n  /v1/  \n",
      includeRegex: true,
    };
    expect(buildScope(form).include).toEqual([
      { pattern: "api", regex: true },
      { pattern: "/v1/", regex: true },
    ]);
  });
  it("reports an invalid regex only when regex is on", () => {
    const form = { ...scopeToForm(DEFAULT_SCOPE), excludeText: "(" };
    expect(validateForm(form)).toBeNull();
    expect(validateForm({ ...form, excludeRegex: true })).toMatch(/Invalid regex/);
  });
  it("rejects nested-quantifier patterns", () => {
    const form = { ...scopeToForm(DEFAULT_SCOPE), includeText: "(a+)+", includeRegex: true };
    expect(validateForm(form)).toMatch(/too slow/);
  });
  it("rejects what the protocol guard would drop", () => {
    const base = scopeToForm(DEFAULT_SCOPE);
    expect(validateForm({ ...base, includeText: "a".repeat(2001) })).toMatch(/rejected/);
    expect(validateForm({ ...base, includeText: "x\n".repeat(201) })).toMatch(/rejected/);
    expect(validateForm({ ...base, methods: ["BAD METHOD"] })).toMatch(/rejected/);
    expect(validateForm({ ...base, includeText: "a".repeat(2000) })).toBeNull();
  });
});
