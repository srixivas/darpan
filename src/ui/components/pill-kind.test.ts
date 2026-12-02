import { describe, expect, it } from "vitest";
import { methodKind, mimeKind, mimeLabel, statusKind } from "./pill-kind";

describe("methodKind", () => {
  it("maps verbs case-insensitively", () => {
    expect(methodKind("GET")).toBe("get");
    expect(methodKind("post")).toBe("post");
    expect(methodKind("PUT")).toBe("put");
    expect(methodKind("PATCH")).toBe("put");
    expect(methodKind("DELETE")).toBe("delete");
    expect(methodKind("OPTIONS")).toBe("options");
    expect(methodKind("HEAD")).toBe("options");
    expect(methodKind("PROPFIND")).toBe("other");
  });
});

describe("statusKind", () => {
  it("buckets by class and treats failed/pending/1xx as idle", () => {
    expect(statusKind({ state: "complete", status: 204 })).toBe("s2xx");
    expect(statusKind({ state: "complete", status: 302 })).toBe("s3xx");
    expect(statusKind({ state: "complete", status: 404 })).toBe("s4xx");
    expect(statusKind({ state: "complete", status: 503 })).toBe("s5xx");
    expect(statusKind({ state: "failed", status: 200 })).toBe("idle");
    expect(statusKind({ state: "pending" })).toBe("idle");
    expect(statusKind({ state: "complete", status: 101 })).toBe("idle");
  });
});

describe("mimeKind and mimeLabel", () => {
  it.each([
    ["application/json; charset=utf-8", "json", "json"],
    ["application/vnd.api+json", "json", "json"],
    ["text/html", "html", "html"],
    ["application/javascript", "js", "js"],
    ["text/javascript", "js", "js"],
    ["text/css", "css", "css"],
    ["image/png", "image", "img"],
    ["font/woff2", "font", "font"],
    ["application/font-woff", "font", "font"],
    ["application/xml", "xml", "xml"],
    ["image/svg+xml", "image", "img"],
    ["application/atom+xml", "xml", "xml"],
    ["application/x-www-form-urlencoded", "form", "form"],
    ["multipart/form-data; boundary=x", "form", "form"],
    ["text/plain", "text", "text"],
    ["application/octet-stream", "bin", "bin"],
    ["", "bin", "bin"],
  ])("%s", (mime, kind, label) => {
    expect(mimeKind(mime)).toBe(kind);
    expect(mimeLabel(mimeKind(mime))).toBe(label);
  });
  it("treats undefined as binary/other", () => {
    expect(mimeKind(undefined)).toBe("bin");
  });
});
