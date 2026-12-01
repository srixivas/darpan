import { describe, expect, it } from "vitest";
import { bodyFromCdp, headersFromCdp, httpVersionFromProtocol, isPreflight } from "./convert";

describe("headersFromCdp", () => {
  it("splits newline-joined multi values into separate headers", () => {
    expect(headersFromCdp({ "set-cookie": "a=1\nb=2", Host: "example.com" })).toEqual([
      { name: "set-cookie", value: "a=1" },
      { name: "set-cookie", value: "b=2" },
      { name: "Host", value: "example.com" },
    ]);
  });
  it("keeps empty values", () => {
    expect(headersFromCdp({ Cookie: "" })).toEqual([{ name: "Cookie", value: "" }]);
  });
});

describe("httpVersionFromProtocol", () => {
  it.each([
    ["h2", "HTTP/2"],
    ["h3", "HTTP/3"],
    ["http/1.1", "HTTP/1.1"],
    ["http/1.0", "HTTP/1.0"],
    ["spdy/3", "SPDY/3"],
    [undefined, "HTTP/1.1"],
  ])("%s -> %s", (p, want) => expect(httpVersionFromProtocol(p)).toBe(want));
});

describe("bodyFromCdp", () => {
  it("passes base64 through", () => {
    expect(bodyFromCdp("AAEC", true)).toEqual({ base64: "AAEC" });
  });
  it("encodes text as utf8 base64", () => {
    expect(bodyFromCdp("héllo", false)).toEqual({ base64: "aMOpbGxv" });
  });
});

describe("isPreflight", () => {
  it("detects by type", () => expect(isPreflight("Preflight", "GET", [])).toBe(true));
  it("detects OPTIONS with ACRM", () =>
    expect(
      isPreflight("Fetch", "OPTIONS", [{ name: "access-control-request-method", value: "PUT" }]),
    ).toBe(true));
  it("plain OPTIONS is not a preflight", () =>
    expect(isPreflight("Fetch", "OPTIONS", [])).toBe(false));
});
