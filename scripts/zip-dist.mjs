// Zips the contents of dist/ as darpan-v<version>.zip (manifest.json at the zip root) plus a
// SHA-256 checksum file. Requires the `zip` CLI (preinstalled on ubuntu runners and macOS).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { findTestHooks } from "./check-dist.mjs";

function fail(message) {
  console.error(`zip-dist: ${message}`);
  process.exit(1);
}

const root = resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

const distManifest = resolve(root, "dist", "manifest.json");
if (!existsSync(distManifest)) fail("dist/manifest.json is missing; run npm run build first");
if (!existsSync(resolve(root, "dist", "THIRD_PARTY_NOTICES.txt"))) {
  fail("dist/THIRD_PARTY_NOTICES.txt is missing; run npm run build first");
}
const hooked = findTestHooks(resolve(root, "dist"));
if (hooked.length) fail(`dist/ contains test hooks (${hooked.join(", ")}); run npm run build`);
const distVersion = JSON.parse(readFileSync(distManifest, "utf8")).version;
if (distVersion !== version) {
  fail(`dist manifest version ${distVersion} does not match package.json ${version}; rebuild`);
}

for (const doc of ["LICENSE", "NOTICE"]) {
  const src = resolve(root, doc);
  const dst = resolve(root, "dist", doc);
  if (!existsSync(src)) fail(`${doc} is missing from repository root`);
  copyFileSync(src, dst);
  if (!existsSync(dst)) fail(`dist/${doc} is missing after copy`);
}

const name = `darpan-v${version}.zip`;
const out = resolve(root, name);

rmSync(out, { force: true });
execFileSync("zip", ["-r", "-X", "-q", out, ".", "-x", "*.DS_Store", "*.map"], {
  cwd: resolve(root, "dist"),
  stdio: "inherit",
});
const sum = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(`${out}.sha256`, `${sum}  ${name}\n`);
console.log(`${name}\n${sum}`);
