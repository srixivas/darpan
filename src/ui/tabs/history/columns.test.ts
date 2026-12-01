import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration, formatTime, splitUrl, statusClass } from "./columns";

describe("columns formatting", () => {
  it("formats time as HH:MM:SS.mmm in local time", () => {
    const d = new Date(2024, 0, 2, 3, 4, 5, 6);
    expect(formatTime(d.getTime())).toBe("03:04:05.006");
  });
  it("formats sizes", () => {
    expect(formatBytes(undefined)).toBe("");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
  it("formats durations", () => {
    expect(formatDuration(undefined)).toBe("");
    expect(formatDuration(12.4)).toBe("12 ms");
    expect(formatDuration(1500)).toBe("1.50 s");
  });
  it("splits url into host and path with query", () => {
    expect(splitUrl("https://example.com:8443/a/b?x=1#h")).toEqual({
      host: "example.com:8443",
      path: "/a/b?x=1",
    });
    expect(splitUrl("not a url")).toEqual({ host: "", path: "not a url" });
  });
  it("classifies status", () => {
    expect(statusClass({ state: "failed" })).toBe("failed");
    expect(statusClass({ state: "pending" })).toBe("pending");
    expect(statusClass({ state: "complete", status: 204 })).toBe("s2xx");
    expect(statusClass({ state: "complete", status: 302 })).toBe("s3xx");
    expect(statusClass({ state: "complete", status: 404 })).toBe("s4xx");
    expect(statusClass({ state: "complete", status: 503 })).toBe("s5xx");
  });
});
