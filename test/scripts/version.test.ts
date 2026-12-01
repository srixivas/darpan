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
  it("targets the top-level version, not a nested one", () => {
    const pkg = '{"version":"0.3.0"}';
    const after = `{\n  "version": "0.0.1",\n  "x": {\n    "version": "9.9.9"\n  }\n}\n`;
    expect(syncVersion(pkg, after)).toBe(after.replace('"0.0.1"', '"0.3.0"'));
    const before = `{\n  "x": {\n    "version": "9.9.9"\n  },\n  "version": "0.0.1"\n}\n`;
    expect(syncVersion(pkg, before)).toBe(before.replace('"0.0.1"', '"0.3.0"'));
  });
  it("throws without a version", () => {
    expect(() => syncVersion("{}", manifest)).toThrow();
    expect(() => syncVersion('{"version":"1.0.0"}', "{}")).toThrow();
    expect(() =>
      syncVersion('{"version":"1.0.0"}', `{\n  "x": {\n    "version": "1"\n  }\n}`),
    ).toThrow();
  });
});

describe("checkVersions", () => {
  const base = { packageVersion: "1.2.3", manifestVersion: "1.2.3" };
  it("passes when all agree or no tag", () => {
    expect(checkVersions(base)).toEqual([]);
    expect(checkVersions({ ...base, refName: "v1.2.3", refType: "tag" })).toEqual([]);
  });
  it("reports manifest mismatch", () => {
    expect(checkVersions({ ...base, manifestVersion: "1.2.2" })).toHaveLength(1);
  });
  it("reports tag mismatch", () => {
    expect(checkVersions({ ...base, refName: "v1.2.4", refType: "tag" })).toHaveLength(1);
  });
  it("rejects non-strict tags", () => {
    for (const refName of ["v1.2", "v1.2.3-rc1", "1.2.3", "v1.2.3.4"]) {
      expect(checkVersions({ ...base, refName, refType: "tag" })).toHaveLength(1);
    }
  });
  it("ignores branch refs", () => {
    expect(checkVersions({ ...base, refName: "main", refType: "branch" })).toEqual([]);
  });
});
