import { describe, expect, it } from "vitest";
import { decodeJwt, isJwtShape } from "./jwt";

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function makeJwt(header: unknown, payload: unknown, sig = "sig123"): string {
  return `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}.${sig}`;
}

describe("isJwtShape", () => {
  it("accepts 3 base64url segments including unsigned JWTs", () => {
    expect(isJwtShape("aa.bb.cc")).toBe(true);
    expect(isJwtShape("aa.bb.")).toBe(true);
    expect(isJwtShape("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.abc_123-XYZ")).toBe(true);
  });

  it("rejects non-JWTs, wrong segment counts, sig len % 4 === 1, and oversized inputs", () => {
    expect(isJwtShape("")).toBe(false);
    expect(isJwtShape("a.bb.cc")).toBe(false);
    expect(isJwtShape("aa.b.cc")).toBe(false);
    expect(isJwtShape("aa.bb")).toBe(false);
    expect(isJwtShape("aa.bb.cc.dd")).toBe(false);
    expect(isJwtShape("aa.bb.c+c")).toBe(false);
    expect(isJwtShape("aa.bb.a")).toBe(false);
    expect(isJwtShape("aa.bb.aaaaa")).toBe(false);
    expect(isJwtShape(`${"a".repeat(32_769)}.bb.cc`)).toBe(false);
  });
});

describe("decodeJwt", () => {
  it("decodes valid JWT with relative expiry in the future", () => {
    const nowMs = 1_700_000_000_000;
    const exp = 1_700_000_000 + 12 * 60;
    const token = makeJwt(
      { alg: "HS256", typ: "JWT" },
      { sub: "alice", iss: "https://example.com", exp, iat: 1_700_000_000 },
    );

    const res = decodeJwt(token, nowMs);
    expect(res).not.toBeNull();
    expect(res?.decoded.alg).toBe("HS256");
    expect(res?.decoded.typ).toBe("JWT");
    expect(res?.decoded.sub).toBe("alice");
    expect(res?.decoded.iss).toBe("https://example.com");
    expect(res?.decoded.exp).toBe(exp);
    expect(res?.tooltip).toBe("JWT (HS256), expires in 12 min (unverified)");
    expect(res?.summary).toContain("alg=HS256");
    expect(res?.summary).toContain("sub=alice");
    expect(res?.summary).toContain("(unverified)");
  });

  it("formats expired JWTs with ago wording and unverified notice", () => {
    const nowMs = 1_700_000_000_000;
    const exp = 1_700_000_000 - 5 * 60;
    const token = makeJwt({ alg: "RS256" }, { sub: "bob", exp });

    const res = decodeJwt(token, nowMs);
    expect(res?.tooltip).toBe("JWT (RS256), expired 5 min ago (unverified)");
  });

  it("handles JWT without exp claim", () => {
    const token = makeJwt({ alg: "HS256" }, { role: "admin" });
    const res = decodeJwt(token);
    expect(res?.tooltip).toBe("JWT (HS256) (unverified)");
  });

  it("decodes UTF-8 payloads cleanly", () => {
    const token = makeJwt({ alg: "HS256" }, { sub: "user-✓" });
    const res = decodeJwt(token);
    expect(res?.decoded.sub).toBe("user-✓");
  });

  it("rejects invalid base64url, non-JSON, or JSON array payloads", () => {
    expect(decodeJwt("not-a-jwt")).toBeNull();
    expect(decodeJwt(`${toBase64Url("not-json")}.${toBase64Url("{}")}.sig`)).toBeNull();
    expect(decodeJwt(`${toBase64Url("[1,2]")}.${toBase64Url("{}")}.sig`)).toBeNull();
    expect(decodeJwt(`${toBase64Url("{}")}.${toBase64Url("[]")}.sig`)).toBeNull();
  });

  it("marks unsigned JWTs (empty signature or alg=none) as unsigned and unverified", () => {
    const emptySig = makeJwt({ alg: "HS256" }, { sub: "alice" }, "");
    const res1 = decodeJwt(emptySig);
    expect(res1?.tooltip).toContain("(unsigned)");
    expect(res1?.tooltip).toContain("(unverified)");
    expect(res1?.summary).toContain("(unsigned)");
    expect(res1?.summary).toContain("(unverified)");

    const algNone = makeJwt({ alg: "none" }, { sub: "alice" }, "sig123");
    const res2 = decodeJwt(algNone);
    expect(res2?.tooltip).toContain("(unsigned)");
    expect(res2?.tooltip).toContain("(unverified)");
    expect(res2?.summary).toContain("(unsigned)");
    expect(res2?.summary).toContain("(unverified)");
  });

  it("strips control characters, caps claim lengths, and guards out-of-range exp", () => {
    const longSub = "a".repeat(200);
    const token = makeJwt(
      { alg: "HS\x00256\n" },
      { sub: `user\x07\x1b${longSub}`, iss: "https://example.com\r\n", exp: 1e15 },
    );
    const res = decodeJwt(token, 1_700_000_000_000);
    expect(res).not.toBeNull();
    const hasControlChar = (s: string | undefined): boolean =>
      s !== undefined &&
      Array.from(s).some((ch) => {
        const code = ch.charCodeAt(0);
        return code < 0x20 || code === 0x7f;
      });
    expect(hasControlChar(res?.tooltip)).toBe(false);
    expect(hasControlChar(res?.summary)).toBe(false);
    expect(res?.tooltip).not.toContain("expires");
    expect(res?.tooltip).not.toContain("expired");
    expect(res?.summary).toContain("…");
  });

  it("sanitizes header and payload into null-prototype objects dropping __proto__ and bounding depth", () => {
    const rawHeader = '{"alg":"HS256","__proto__":{"polluted":true}}';
    let nested = '{"leaf":1}';
    for (let i = 0; i < 40; i++) nested = `{"n":${nested}}`;
    const rawPayload = `{"sub":"alice","__proto__":{"admin":true},"deep":${nested}}`;
    const token = `${toBase64Url(rawHeader)}.${toBase64Url(rawPayload)}.sig123`;

    const res = decodeJwt(token);
    expect(res).not.toBeNull();
    expect(Object.getPrototypeOf(res?.decoded.header)).toBeNull();
    expect(Object.getPrototypeOf(res?.decoded.payload)).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(res?.decoded.header, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(res?.decoded.payload, "__proto__")).toBe(false);

    // Verify depth is bounded to 32
    let cur: unknown = res?.decoded.payload.deep;
    let depth = 0;
    while (cur !== null && typeof cur === "object") {
      depth++;
      cur = (cur as Record<string, unknown>).n;
    }
    expect(depth).toBeLessThanOrEqual(32);
  });
});
