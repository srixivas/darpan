import { describe, expect, it } from "vitest";
import { createSecretMasker } from "./masker";

describe("createSecretMasker", () => {
  it("gives a repeated value the same placeholder and a new value the next one", () => {
    const m = createSecretMasker();
    expect(m.mask("abc")).toBe("<secret-1>");
    expect(m.mask("def")).toBe("<secret-2>");
    expect(m.mask(" abc ")).toBe("<secret-1>");
    expect(m.count()).toBe(2);
  });

  it("keeps separate numbering per masker and never echoes the value", () => {
    expect(createSecretMasker().mask("zzz")).toBe("<secret-1>");
    expect(createSecretMasker().mask("zzz")).not.toContain("zzz");
  });

  it("scrubs echoed copies of a value, plain or URL-encoded, but not short values", () => {
    const m = createSecretMasker();
    m.mask("tok 999");
    m.mask("1");
    const out = m.scrub('path=/echo?t=tok 999&u=tok%20999 n=1 "1"');
    expect(out).not.toContain("999");
    expect(out).toContain("<secret-1>");
    expect(out).toContain("n=1");
  });
});
