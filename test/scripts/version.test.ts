import { describe, expect, it } from "vitest";
import { syncVersion } from "../../scripts/sync-version.mjs";
import { checkVersions } from "../../scripts/check-version.mjs";

describe("syncVersion", () => {
  const manifest = `{\n  "name": "X",\n  "version": "0.0.1",\n  "permissions": ["a", "b"]\n}\n`;
  it("replaces only the version and keeps formatting", () => {
    const out = syncVersion(JSON.stringify({ version: "0.2.0" }), manifest);
    expect(out).toBe(manifest.replace("0.0.1", "0.2.0"));
    expect(JSON.parse(out).version).toBe("0.2.0");
  });
  it("throws without a version", () => {
    expect(() => syncVersion("{}", manifest)).toThrow();
    expect(() => syncVersion('{"version":"1.0.0"}', "{}")).toThrow();
  });
});

describe("checkVersions", () => {
  it("passes when all agree or no tag", () => {
    expect(checkVersions({ packageVersion: "1.2.3", manifestVersion: "1.2.3" })).toEqual([]);
    expect(
      checkVersions({ packageVersion: "1.2.3", manifestVersion: "1.2.3", refName: "v1.2.3" }),
    ).toEqual([]);
  });
  it("reports manifest mismatch", () => {
    expect(checkVersions({ packageVersion: "1.2.3", manifestVersion: "1.2.2" })).toHaveLength(1);
  });
  it("reports tag mismatch", () => {
    expect(
      checkVersions({ packageVersion: "1.2.3", manifestVersion: "1.2.3", refName: "v1.2.4" }),
    ).toHaveLength(1);
  });
});
