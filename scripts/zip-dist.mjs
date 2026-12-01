// Zips the contents of dist/ as darpan-v<version>.zip (manifest.json at the zip root) plus a
// SHA-256 checksum file. Requires the `zip` CLI (preinstalled on ubuntu runners and macOS).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const name = `darpan-v${version}.zip`;
const out = resolve(root, name);

rmSync(out, { force: true });
execFileSync("zip", ["-r", "-X", "-q", out, "."], { cwd: resolve(root, "dist"), stdio: "inherit" });
const sum = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(`${out}.sha256`, `${sum}  ${name}\n`);
console.log(`${name}\n${sum}`);
