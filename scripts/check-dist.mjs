// Fails when a build directory carries the AI assist end-to-end test hooks. Those exist only in
// npm run test:e2e builds (dist-e2e/); a dist/ with them must never be checked off or packaged.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TEST_HOOK_MARKERS = [
  "aiAssistTestHooks",
  "aiAssistTestPermissionLog",
  "aiAssistTestGranted",
];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** Paths (relative to `dir`) of text files that contain a test-hook marker. */
export function findTestHooks(dir) {
  return files(dir)
    .filter((f) => /\.(js|mjs|html|json|css|txt)$/.test(f))
    .filter((f) => {
      const text = readFileSync(f, "utf8");
      return TEST_HOOK_MARKERS.some((m) => text.includes(m));
    })
    .map((f) => relative(dir, f));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? resolve(import.meta.dirname, "..", "dist"));
  const hits = findTestHooks(dir);
  if (hits.length) {
    console.error(`check-dist: test hooks found in a production build:\n  ${hits.join("\n  ")}`);
    process.exit(1);
  }
  console.log("check-dist: no test hooks in the build");
}
