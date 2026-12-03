import { describe, expect, it } from "vitest";
import { detectCredentials } from "./detect";

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function makeJwt(header: unknown, payload: unknown, sig = "sig1234556"): string {
  return `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}.${sig}`;
}

describe("detectCredentials", () => {
  it("detects request headers, cookies, query, and JSON body credentials with exact CRLF spans", () => {
    const nowMs = 1_700_000_000_000;
    const jwt = makeJwt({ alg: "HS256" }, { sub: "alice", exp: 1_700_000_600 });
    const raw =
      `POST /api/login?api_key=qkey123456 HTTP/1.1\r\n` +
      `Host: example.com\r\n` +
      `Authorization: Bearer ${jwt}\r\n` +
      `X-API-Key: hdrkey987654\r\n` +
      `X-Unexpected: ${jwt}\r\n` +
      `Cookie: sid=sess12345; prefs=dark\r\n` +
      `Content-Type: application/json\r\n` +
      `\r\n` +
      `{"password":"secretpassword","note":"hello","nested":{"jwt_val":"${jwt}"}}`;

    const matches = detectCredentials(raw, { direction: "request", nowMs });

    const byKey = new Map(matches.map((m) => [`${m.source}:${m.name}`, m]));
    expect(byKey.get("header:Authorization")?.kind).toBe("jwt");
    expect(byKey.get("header:Authorization")?.maskedValue).toBe("Bearer ey…56");
    expect(byKey.get("header:Authorization")?.jwt?.sub).toBe("alice");
    expect(byKey.get("header:Authorization")?.tooltip).toContain("(unverified)");

    expect(byKey.get("header:X-API-Key")?.kind).toBe("api-key");
    expect(byKey.get("header:X-Unexpected")?.kind).toBe("jwt");
    expect(byKey.get("cookie:sid")?.kind).toBe("cookie");
    expect(byKey.get("cookie:prefs")?.kind).toBe("cookie");
    expect(byKey.get("query:api_key")?.kind).toBe("api-key");
    expect(byKey.get("json:password")?.kind).toBe("password");
    expect(byKey.get("json:nested.jwt_val")?.kind).toBe("jwt");

    for (const m of matches) {
      expect(m.span).toBeDefined();
      const sliced = m.span ? raw.slice(m.span.start, m.span.end) : "";
      if (m.source === "header" || m.source === "cookie" || m.source === "set-cookie") {
        expect(sliced).toBe(m.value);
      } else {
        expect(sliced).toContain(m.value);
      }
    }
  });

  it("detects Set-Cookie attributes and Basic auth in responses/requests", () => {
    const raw =
      `HTTP/1.1 200 OK\r\n` +
      `Set-Cookie: auth_sid=cookieval99; Path=/; HttpOnly; Secure; SameSite=Strict\r\n` +
      `\r\n`;
    const matches = detectCredentials(raw, { direction: "response" });
    expect(matches).toHaveLength(1);
    const first = matches[0];
    expect(first?.source).toBe("set-cookie");
    expect(first?.kind).toBe("set-cookie");
    expect(first?.details).toBe("Path=/; HttpOnly; Secure; SameSite=Strict");
    expect(first?.cookieAttrs?.httpOnly).toBe(true);
    expect(first?.span ? raw.slice(first.span.start, first.span.end) : undefined).toBe(
      "cookieval99",
    );
  });

  it("detects form and multipart credentials", () => {
    const formRaw =
      `POST /form HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded\r\n\r\n` +
      `username=alice&csrf_token=csrfval12345`;
    const formMatches = detectCredentials(formRaw, { direction: "request" });
    expect(formMatches).toHaveLength(1);
    expect(formMatches[0]?.source).toBe("form");
    expect(formMatches[0]?.kind).toBe("csrf");

    const mpRaw =
      `POST /upload HTTP/1.1\r\nContent-Type: multipart/form-data; boundary=BOUND\r\n\r\n` +
      `--BOUND\r\nContent-Disposition: form-data; name="access_token"\r\n\r\ntok123456789\r\n--BOUND--`;
    const mpMatches = detectCredentials(mpRaw, { direction: "request" });
    expect(mpMatches).toHaveLength(1);
    expect(mpMatches[0]?.source).toBe("multipart");
    expect(mpMatches[0]?.kind).toBe("token");
    expect(mpMatches[0]?.value).toBe("tok123456789");
  });

  it("caps total matches to maxMatches", () => {
    const cookies = Array.from({ length: 30 }, (_, i) => `c${i}=val${i}`).join("; ");
    const raw = `GET / HTTP/1.1\r\nCookie: ${cookies}\r\n\r\n`;
    const matches = detectCredentials(raw, { direction: "request", maxMatches: 5 });
    expect(matches).toHaveLength(5);
  });

  it("extracts nested JSON leaf keys, skips boolean/null, and honors exclusions before JWT decoding", () => {
    const jwt = makeJwt({ alg: "HS256" }, { sub: "alice" });
    const raw =
      `POST /api/data HTTP/1.1\r\n` +
      `Content-Type: application/json\r\n` +
      `X-Excluded-Jwt: ${jwt}\r\n` +
      `X-Empty-Secret: \r\n` +
      `\r\n` +
      `{"user":{"password":"pw1","is_password":true,"null_token":null},"items":[{"api_key":"k123"}],"tokens":["t123"],"nested":{"ignored_jwt":"${jwt}"}}`;

    const matches = detectCredentials(raw, {
      direction: "request",
      rules: {
        extraHeaders: [],
        excludedHeaders: ["x-excluded-jwt"],
        extraParams: [],
        excludedParams: ["ignored_jwt"],
      },
    });

    const byKey = new Map(matches.map((m) => [`${m.source}:${m.name}`, m]));
    expect(byKey.get("json:user.password")?.kind).toBe("password");
    expect(byKey.get("json:items[0].api_key")?.kind).toBe("api-key");
    expect(byKey.get("json:tokens[0]")?.kind).toBe("token");
    expect(byKey.has("json:user.is_password")).toBe(false);
    expect(byKey.has("json:user.null_token")).toBe(false);
    expect(byKey.has("header:X-Excluded-Jwt")).toBe(false);
    expect(byKey.has("header:X-Empty-Secret")).toBe(false);
    expect(byKey.has("json:nested.ignored_jwt")).toBe(false);
  });

  it("handles tab-separated Authorization, non-bearer schemes, and Bearer <jwt> in generic headers/params", () => {
    const jwt = makeJwt({ alg: "HS256" }, { sub: "bob" });
    const raw =
      `GET /cb?auth_hdr=Bearer%20${jwt} HTTP/1.1\r\n` +
      `Authorization: Basic\tdXNlcjpwYXNz\r\n` +
      `Proxy-Authorization: ApiKey customval\r\n` +
      `X-Custom-Token: Bearer ${jwt}\r\n` +
      `\r\n`;

    const matches = detectCredentials(raw, { direction: "request" });
    const byKey = new Map(matches.map((m) => [`${m.source}:${m.name}`, m]));
    expect(byKey.get("header:Authorization")?.kind).toBe("basic");
    expect(byKey.get("header:Proxy-Authorization")?.kind).toBe("token");
    expect(byKey.get("header:X-Custom-Token")?.kind).toBe("jwt");
    expect(byKey.get("header:X-Custom-Token")?.jwt?.sub).toBe("bob");
    expect(byKey.get("query:auth_hdr")?.kind).toBe("jwt");
    expect(byKey.get("query:auth_hdr")?.jwt?.sub).toBe("bob");
  });

  it("combines JWT summary and cookie attributes in Set-Cookie details", () => {
    const jwt = makeJwt({ alg: "HS256" }, { sub: "alice" });
    const raw = `HTTP/1.1 200 OK\r\n` + `Set-Cookie: session=${jwt}; Path=/; HttpOnly\r\n` + `\r\n`;

    const matches = detectCredentials(raw, { direction: "response" });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.kind).toBe("jwt");
    expect(matches[0]?.details).toContain("alg=HS256");
    expect(matches[0]?.details).toContain("Path=/; HttpOnly");
    expect(matches[0]?.details).toContain(" · ");
  });

  it("handles empty, malformed, and binary-like inputs without throwing", () => {
    expect(detectCredentials("", { direction: "request" })).toEqual([]);
    expect(detectCredentials("\x00\x01\x02\xff\xfe", { direction: "request" })).toEqual([]);
    expect(detectCredentials("NOT HTTP", { direction: "response" })).toEqual([]);
  });
});
