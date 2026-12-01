// Copies the version from package.json into public/manifest.json, keeping formatting.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION_LINE = /^(\s*"version"\s*:\s*)"[^"]*"/m;

/** Returns manifest text with its top-level "version" replaced; formatting is untouched. */
export function syncVersion(packageJsonText, manifestText) {
  const { version } = JSON.parse(packageJsonText);
  if (typeof version !== "string" || version === "") throw new Error("package.json has no version");
  if (!VERSION_LINE.test(manifestText)) throw new Error("manifest has no version field");
  return manifestText.replace(VERSION_LINE, (_m, prefix) => `${prefix}${JSON.stringify(version)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkgPath = new URL("../package.json", import.meta.url);
  const manifestPath = new URL("../public/manifest.json", import.meta.url);
  const next = syncVersion(readFileSync(pkgPath, "utf8"), readFileSync(manifestPath, "utf8"));
  writeFileSync(manifestPath, next);
  console.log(`manifest.json version set to ${JSON.parse(next).version}`);
}
