// Copies the version from package.json into public/manifest.json, keeping formatting.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Top-level key only: exactly two spaces of indentation, so nested "version" keys are ignored.
const VERSION_LINE = /^( {2}"version"\s*:\s*)"[^"]*"/m;

/** Returns manifest text with its top-level "version" replaced; formatting is untouched. */
export function syncVersion(packageJsonText, manifestText) {
  const { version } = JSON.parse(packageJsonText);
  if (typeof version !== "string" || version === "") throw new Error("package.json has no version");
  if (!VERSION_LINE.test(manifestText)) throw new Error("manifest has no version field");
  return manifestText.replace(VERSION_LINE, (_m, prefix) => `${prefix}${JSON.stringify(version)}`);
}

function fail(message) {
  console.error(`sync-version: ${message}`);
  process.exit(1);
}

function readText(url, label) {
  try {
    return readFileSync(url, "utf8");
  } catch (err) {
    return fail(`cannot read ${label}: ${err.code ?? err.message}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkgPath = new URL("../package.json", import.meta.url);
  const manifestPath = new URL("../public/manifest.json", import.meta.url);
  const pkg = readText(pkgPath, "package.json");
  const manifest = readText(manifestPath, "public/manifest.json");
  let next;
  try {
    next = syncVersion(pkg, manifest);
    writeFileSync(manifestPath, next);
  } catch (err) {
    fail(err.message);
  }
  console.log(`manifest.json version set to ${JSON.parse(next).version}`);
}
