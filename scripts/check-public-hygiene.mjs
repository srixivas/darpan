// Fails when the tracked tree contains machine paths, private markers, offensive-feature vocabulary
// in shipped code, forbidden paths, manifest drift, foreign lockfile registries or oversized files.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PERMISSIONS = ["debugger", "storage", "tabs", "unlimitedStorage", "sidePanel"];
export const MAX_FILE_BYTES = 1024 * 1024;

// Case-sensitive: home-directory style absolute paths and private edition markers.
const TEXT_RULES = [
  { re: /\/Users\/[A-Za-z0-9._-]+/, why: "absolute macOS home path" },
  { re: /\/home\/[a-z_][a-z0-9_-]*\//, why: "absolute Linux home path" },
  { re: /darpan-(private|pro)(?![a-z])/i, why: "private edition marker" },
];
const VOCAB = /payload[ -]?list|wordlist|fuzz|intruder|brute-?force|exploit|steal/i;
const VOCAB_SCOPE = /^(src|public)\//;
// path -> vocabulary terms that are legitimate there (for example a test name).
export const VOCAB_ALLOW = {};

const PATH_RULES = [
  [/^(plugins|private)\//, "private or plugin directory"],
  [/(^|\/)payloads\//, "payloads directory"],
  [/(^|\/)wordlists\//, "wordlists directory"],
  [/\.private\.[^/]+$/, "*.private.* file"],
  // #107 will replace this with an explicit single-plugin allowlist.
  [
    /^src\/extensions\/(?!(?:index|ui)\.ts$)/,
    "file under src/extensions/ besides index.ts and ui.ts",
  ],
];

// The checker and its tests spell out the forbidden strings.
const SELF =
  /^(scripts\/check-public-hygiene\.(mjs|d\.mts)|test\/scripts\/public-hygiene\.test\.ts)$/;
const BINARY = /\.(png|ico|jpg|webp|woff2?|zip)$/i;

export function checkPaths(files) {
  const problems = [];
  for (const f of files) {
    for (const [re, why] of PATH_RULES) if (re.test(f)) problems.push(`${f}: ${why}`);
  }
  return problems;
}

export function checkText(file, text) {
  if (SELF.test(file)) return [];
  const problems = [];
  for (const { re, why } of TEXT_RULES) if (re.test(text)) problems.push(`${file}: ${why}`);
  if (VOCAB_SCOPE.test(file)) {
    const allowed = VOCAB_ALLOW[file] ?? [];
    for (const line of text.split("\n")) {
      const m = VOCAB.exec(line);
      if (m && !allowed.includes(m[0].toLowerCase())) {
        problems.push(`${file}: offensive-feature vocabulary "${m[0]}"`);
        break;
      }
    }
  }
  return problems;
}

// The public registry must stay empty; #107 will replace this with an explicit single-plugin allowlist.
const EMPTY_REGISTRY = /export const PLUGINS: readonly DarpanPlugin\[\] = \[\];/;

const EMPTY_UI_REGISTRY = /export const UI_PLUGINS: readonly DarpanUiPlugin\[\] = \[\];/;

export function checkUiRegistry(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return EMPTY_UI_REGISTRY.test(code)
    ? []
    : ["src/extensions/ui.ts: UI_PLUGINS must be an empty array"];
}

export function checkRegistry(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return EMPTY_REGISTRY.test(code)
    ? []
    : ["src/extensions/index.ts: PLUGINS must be an empty array"];
}

export function checkManifest(manifest) {
  const problems = [];
  const perms = [...(manifest.permissions ?? [])].sort();
  if (JSON.stringify(perms) !== JSON.stringify([...PERMISSIONS].sort())) {
    problems.push(`manifest permissions must be exactly: ${PERMISSIONS.join(", ")}`);
  }
  for (const key of [
    "key",
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
  ]) {
    if (key in manifest) problems.push(`manifest must not declare "${key}"`);
  }
  return problems;
}

export function checkLockfile(lock) {
  const problems = [];
  for (const [path, info] of Object.entries(lock.packages ?? {})) {
    const url = info.resolved;
    if (url && !url.startsWith("https://registry.npmjs.org/")) {
      problems.push(`package-lock.json: ${path} resolves outside registry.npmjs.org`);
    }
  }
  return problems;
}

export function checkSizes(sizes) {
  return sizes
    .filter(([, size]) => size > MAX_FILE_BYTES)
    .map(([f, size]) => `${f}: ${size} bytes exceeds the 1 MB limit`);
}

export function runChecks(root) {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  const abs = (f) => resolve(root, f);
  const problems = checkPaths(files);
  for (const f of files) {
    if (BINARY.test(f) || f === "package-lock.json") continue;
    problems.push(...checkText(f, readFileSync(abs(f), "utf8")));
  }
  problems.push(...checkRegistry(readFileSync(abs("src/extensions/index.ts"), "utf8")));
  problems.push(...checkUiRegistry(readFileSync(abs("src/extensions/ui.ts"), "utf8")));
  problems.push(...checkManifest(JSON.parse(readFileSync(abs("public/manifest.json"), "utf8"))));
  problems.push(...checkLockfile(JSON.parse(readFileSync(abs("package-lock.json"), "utf8"))));
  problems.push(...checkSizes(files.map((f) => [f, statSync(abs(f)).size])));
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = runChecks(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  if (problems.length) {
    console.error(`public hygiene check failed:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("public hygiene check passed");
}
