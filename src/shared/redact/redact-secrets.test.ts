import { describe, expect, it } from "vitest";
import { bytesToBase64 } from "../http/bytes";
import type { Header, HttpRequest } from "../http/types";
import { DEFAULT_CREDENTIAL_RULES } from "../credentials";
import {
  redactHeaders,
  redactRequest,
  redactResponse,
  redactSecrets,
  redactUrl,
} from "./redact-secrets";

const base: HttpRequest = {
  method: "GET",
  url: "https://example.com/a",
  httpVersion: "HTTP/1.1",
  headers: [],
};
const one = (name: string, value: string): Header => {
  const [h] = redactHeaders([{ name, value }]);
  if (!h) throw new Error("no header returned");
  return h;
};

describe("redactHeaders", () => {
  it("keeps the auth scheme and hides the credential", () => {
    expect(one("Authorization", "Bearer abc")).toEqual({
      name: "Authorization",
      value: "Bearer <redacted>",
    });
    expect(one("Proxy-Authorization", "Basic dXNlcjpwdw==").value).toBe("Basic <redacted>");
    expect(one("Authorization", "rawtoken").value).toBe("<redacted>");
  });

  it("redacts every cookie value but keeps names", () => {
    expect(one("Cookie", "a=1; b=2; flag").value).toBe("a=<redacted>; b=<redacted>; <redacted>");
  });

  it("redacts the Set-Cookie pair and keeps attributes", () => {
    expect(one("Set-Cookie", "sid=xyz; Path=/; HttpOnly").value).toBe(
      "sid=<redacted>; Path=/; HttpOnly",
    );
  });

  it.each(["X-API-Key", "X-Auth-Token", "X-CSRF-Token", "X-Access-Token", "x_api_key"])(
    "redacts token header %s in any case",
    (name) => {
      expect(one(name, "s3cret").value).toBe("<redacted>");
      expect(one(name.toUpperCase(), "s3cret").value).toBe("<redacted>");
    },
  );

  it("redacts case variants of the fixed headers", () => {
    expect(one("aUtHoRiZaTiOn", "Bearer abc").value).toBe("Bearer <redacted>");
    expect(one("COOKIE", "a=1").value).toBe("a=<redacted>");
  });

  it("redacts duplicate headers independently", () => {
    const out = redactHeaders([
      { name: "Cookie", value: "a=1" },
      { name: "Accept", value: "*/*" },
      { name: "Cookie", value: "b=2" },
    ]);
    expect(out.map((h) => h.value)).toEqual(["a=<redacted>", "*/*", "b=<redacted>"]);
  });

  it("leaves lookalikes and ordinary headers alone", () => {
    for (const name of ["X-API-Keyboard", "Accept", "Content-Type", "Author", "WWW-Authenticate"]) {
      expect(one(name, "v").value).toBe("v");
    }
  });

  it("does not mutate its input", () => {
    const input = [{ name: "Cookie", value: "a=1" }];
    redactHeaders(input);
    expect(input[0]?.value).toBe("a=1");
  });
});

describe("redactUrl", () => {
  it("redacts token params and keeps the rest", () => {
    expect(redactUrl("https://example.com/p?access_token=abc&q=1&API_KEY=k#frag")).toBe(
      "https://example.com/p?access_token=<redacted>&q=1&API_KEY=<redacted>#frag",
    );
  });

  it("handles encoded names, valueless params and no query", () => {
    expect(redactUrl("https://example.com/p?api%5Fkey=k&flag")).toBe(
      "https://example.com/p?api%5Fkey=<redacted>&flag",
    );
    expect(redactUrl("https://example.com/p")).toBe("https://example.com/p");
    expect(redactUrl("https://example.com/p#access_token=abc")).toBe(
      "https://example.com/p#access_token=<redacted>",
    );
  });

  it("survives malformed escapes", () => {
    expect(redactUrl("https://example.com/?%E0%A4%A=1&token=t")).toBe(
      "https://example.com/?%E0%A4%A=1&token=<redacted>",
    );
  });
});

describe("redactSecrets", () => {
  it("omits binary bodies instead of copying them", () => {
    const body = { base64: bytesToBase64(new Uint8Array([0, 255, 128, 7])) };
    const req: HttpRequest = {
      ...base,
      method: "POST",
      headers: [{ name: "Cookie", value: "a=1" }],
      body,
    };
    const out = redactSecrets(req);
    expect(out.body).not.toBe(body);
    expect(redactRequest(req).bodyOmitted).toBe(true);
    expect(out.method).toBe("POST");
    expect(out.headers[0]?.value).toBe("a=<redacted>");
  });

  it("handles huge input", () => {
    const headers = Array.from({ length: 5000 }, (_, i) => ({ name: "Cookie", value: `c${i}=v` }));
    const url = `https://example.com/?${"x=1&".repeat(50000)}token=zzz`;
    const out = redactSecrets({ ...base, url, headers });
    expect(out.url.endsWith("token=<redacted>")).toBe(true);
    expect(out.headers[4999]?.value).toBe("c4999=<redacted>");
    const big = redactHeaders([
      { name: "Authorization", value: `Bearer ${"a".repeat(1_000_000)}` },
    ]);
    expect(big[0]?.value).toBe("Bearer <redacted>");
  });
});

describe("review scenarios", () => {
  it.each(["X-CSRFToken", "X-AccessToken", "X-AuthToken", "X-SessionToken", "X-Authorization"])(
    "redacts %s",
    (name) => expect(one(name, "v").value).toBe("<redacted>"),
  );

  it("applies custom credential rules to headers and params", () => {
    const rules = {
      ...DEFAULT_CREDENTIAL_RULES,
      extraHeaders: ["x-internal"],
      extraParams: ["ticket"],
    };
    expect(redactHeaders([{ name: "X-Internal", value: "v" }], rules)[0]?.value).toBe("<redacted>");
    expect(redactUrl("https://example.com/?ticket=1&a=2", rules)).toBe(
      "https://example.com/?ticket=<redacted>&a=2",
    );
  });

  it("redacts URL userinfo, camelCase params and fragment params", () => {
    expect(
      redactUrl("https://user:pass@example.com/p?accessToken=1&sig=2#access_token=3&x=4"),
    ).toBe(
      "https://<redacted>@example.com/p?accessToken=<redacted>&sig=<redacted>#access_token=<redacted>&x=4",
    );
    expect(redactUrl("https://example.com/a@b?x=1")).toBe("https://example.com/a@b?x=1");
    expect(redactUrl("https://example.com/p#section")).toBe("https://example.com/p#section");
  });

  it("redacts nameless cookies and unknown authorization schemes", () => {
    expect(one("Cookie", "abcdef123").value).toBe("<redacted>");
    expect(one("Cookie", "a=1; rawvalue").value).toBe("a=<redacted>; <redacted>");
    expect(one("Authorization", "secrettoken extra").value).toBe("<redacted>");
    expect(one("Authorization", "Basic abc").value).toBe("Basic <redacted>");
  });

  it("redacts a JSON body sent as text/plain", () => {
    const body = { base64: bytesToBase64(new TextEncoder().encode('{"password":"x"}')) };
    const out = redactSecrets({ ...base, method: "POST", body }, undefined);
    expect(atob(out.body?.base64 ?? "")).toBe('{"password":"<redacted>"}');
  });
});

describe("redactResponse and custom masks", () => {
  const res = {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [
      { name: "Set-Cookie", value: "sid=abc123; Path=/" },
      { name: "Content-Type", value: "application/json" },
    ],
    body: { base64: bytesToBase64(new TextEncoder().encode('{"access_token":"abc123","n":1}')) },
  };

  it("redacts Set-Cookie and body fields in a response, leaving the input untouched", () => {
    const before = JSON.stringify(res);
    const out = redactResponse(res);
    expect(out.response.headers[0]?.value).toBe("sid=<redacted>; Path=/");
    expect(atob(out.response.body?.base64 ?? "")).toBe('{"access_token":"<redacted>","n":1}');
    expect(JSON.stringify(res)).toBe(before);
  });

  it("fails closed on a binary response body", () => {
    const bin = { ...res, body: { base64: bytesToBase64(new Uint8Array([0, 1, 2])) } };
    const out = redactResponse(bin);
    expect(out.bodyOmitted).toBe(true);
    expect(atob(out.response.body?.base64 ?? "")).toContain("<body redacted");
  });

  it("uses the supplied mask in headers, URLs and bodies", () => {
    const mask = (v: string) => `<m:${v.length}>`;
    expect(
      redactHeaders([{ name: "Authorization", value: "Bearer abcd" }], undefined, mask)[0]?.value,
    ).toBe("Bearer <m:4>");
    expect(redactUrl("https://u:pw@example.com/?token=xyz", undefined, mask)).toBe(
      "https://<m:4>@example.com/?token=<m:3>",
    );
    expect(atob(redactResponse(res, undefined, mask).response.body?.base64 ?? "")).toBe(
      '{"access_token":"<m:6>","n":1}',
    );
  });
});

describe("value-shaped secrets", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
  const b64 = (s: string) => bytesToBase64(new TextEncoder().encode(s));
  const decode = (b?: { base64: string }) => atob(b?.base64 ?? "");

  it("redacts URL-valued headers and JWTs in any header", () => {
    const out = redactHeaders([
      { name: "Location", value: "https://example.com/cb?code=1&token=locsecret1" },
      { name: "Referer", value: "https://u:pw12@example.com/a?access_token=refsecret1" },
      { name: "X-Debug", value: jwt },
      { name: "Accept", value: "text/html" },
    ]);
    expect(out[0]?.value).toBe("https://example.com/cb?code=1&token=<redacted>");
    expect(out[1]?.value).toBe("https://<redacted>@example.com/a?access_token=<redacted>");
    expect(out[2]?.value).toBe("<redacted>");
    expect(out[3]?.value).toBe("text/html");
  });

  it("redacts token path segments in the request URL and keeps UUIDs", () => {
    expect(redactUrl("https://example.com/reset/a8Fk29xQp0Lm3Zr7?x=1")).toBe(
      "https://example.com/reset/<redacted>?x=1",
    );
    const keep = "https://example.com/u/123e4567-e89b-12d3-a456-426614174000";
    expect(redactUrl(keep)).toBe(keep);
  });

  it("redacts JWTs, URL params and prefixed tokens in JSON and text bodies under neutral keys", () => {
    const json = redactResponse({
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Content-Type", value: "application/json" }],
      body: {
        base64: b64(`{"data":"${jwt}","url":"https://x.example/?token=abc999","n":"hello"}`),
      },
    });
    expect(decode(json.response.body)).toBe(
      '{"data":"<redacted>","url":"https://x.example/?token=<redacted>","n":"hello"}',
    );
    const text = redactResponse({
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Content-Type", value: "text/html" }],
      body: { base64: b64("Your link: https://x.example/verify/a8Fk29xQp0Lm3Zr7 thanks") },
    });
    expect(decode(text.response.body)).toBe(
      "Your link: https://x.example/verify/<redacted> thanks",
    );
  });
});
