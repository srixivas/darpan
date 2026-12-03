import { describe, expect, it } from "vitest";
import { authSummary, signalLabel } from "./labels";

describe("auth labels", () => {
  it("labels each signal kind", () => {
    expect(signalLabel({ kind: "authorization", scheme: "Bearer" })).toBe("Bearer");
    expect(signalLabel({ kind: "authorization", scheme: "other" })).toBe("Authorization");
    expect(signalLabel({ kind: "proxy-authorization", scheme: "Basic" })).toBe("Proxy Basic");
    expect(signalLabel({ kind: "proxy-authorization", scheme: "other" })).toBe(
      "Proxy-Authorization",
    );
    expect(signalLabel({ kind: "cookie", count: 3 })).toBe("Cookie (3)");
    expect(signalLabel({ kind: "header", name: "x-api-key" })).toBe("x-api-key");
    expect(signalLabel({ kind: "query", name: "jwt" })).toBe("?jwt");
  });

  it("summarises authn and unauthn", () => {
    expect(
      authSummary({
        state: "authn",
        signals: [
          { kind: "authorization", scheme: "Bearer" },
          { kind: "cookie", count: 3 },
        ],
      }),
    ).toEqual({
      text: "authn",
      title:
        "Bearer, Cookie (3). Any cookie counts; session cookie selection comes with the Credentials panel",
    });
    expect(
      authSummary({ state: "authn", signals: [{ kind: "authorization", scheme: "Bearer" }] }).title,
    ).toBe("Bearer");
    expect(authSummary({ state: "authn", signals: [] }).title).toBe(
      "Requests carrying credentials",
    );
    expect(authSummary({ state: "unauthn", signals: [] })).toEqual({
      text: "unauthn",
      title: "No credentials sent",
    });
  });
});
