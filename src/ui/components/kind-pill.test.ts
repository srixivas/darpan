import { describe, expect, it } from "vitest";
import { KIND_KEYS } from "../../shared/kind";
import { TOKEN_NAMES } from "../theme/tokens";
import { PROFILES } from "../theme/profiles";
import { kindToken, KIND_TONES, mismatchText } from "./kind-pill";

describe("kindToken", () => {
  it("maps every kind key and special tone to a pill token present in every theme", () => {
    for (const tone of KIND_TONES) {
      const token = `pill-${kindToken(tone)}`;
      expect(TOKEN_NAMES as readonly string[], tone).toContain(token);
      for (const p of PROFILES) expect(Object.keys(p.tokens), `${p.id} ${token}`).toContain(token);
    }
    for (const k of KIND_KEYS) expect(KIND_TONES).toContain(k);
  });

  it("gives GraphQL mutation and introspection their own colours", () => {
    const tokens = new Set(
      ["graphql", "gql-mutation", "gql-introspection"].map((t) => kindToken(t as never)),
    );
    expect(tokens.size).toBe(3);
  });
});

describe("mismatchText", () => {
  it("says what was declared and what it looks like", () => {
    expect(mismatchText({ side: "response", declared: "text/html", looks: "json" })).toBe(
      "declared text/html, looks like json",
    );
    expect(mismatchText({ side: "request", declared: null, looks: "xml" })).toBe(
      "no type declared, looks like xml",
    );
  });
});
