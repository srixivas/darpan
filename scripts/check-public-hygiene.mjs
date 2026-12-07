// Fails when the tracked tree contains machine paths, private markers, offensive-feature vocabulary
// in shipped code, forbidden paths, manifest drift, foreign lockfile registries or oversized files.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PERMISSIONS = ["debugger", "storage", "tabs", "unlimitedStorage", "sidePanel"];
export const MAX_FILE_BYTES = 1024 * 1024;
// The only optional hosts: the AI assist plugin's providers, each requested on its own when
// enabled. The last two are for a local model server and never reach off the machine.
export const AI_PROVIDER_ORIGINS = [
  "https://api.anthropic.com/*",
  "https://api.openai.com/*",
  "https://generativelanguage.googleapis.com/*",
  "https://openrouter.ai/*",
  "http://localhost/*",
  "http://127.0.0.1/*",
];

// Case-sensitive: home-directory style absolute paths and private edition markers.
const TEXT_RULES = [
  { re: /\/Users\/[A-Za-z0-9._-]+/, why: "absolute macOS home path" },
  { re: /\/home\/[a-z_][a-z0-9_-]*\//, why: "absolute Linux home path" },
  { re: /darpan-(private|pro)(?![a-z])/i, why: "private edition marker" },
];
const VOCAB = /payload[ -]?list|wordlist|fuzz|intruder|brute-?force|exploit|steal/i;
const VOCAB_SCOPE = /^(src|public|plugins)\//;
// path -> vocabulary terms that are legitimate there (for example a test name).
export const VOCAB_ALLOW = {};

const PATH_RULES = [
  [/^private\//, "private directory"],
  // The one public plugin; any other plugin directory stays out of the public tree.
  [/^plugins\/(?!ai-assist\/)/, "plugin directory other than plugins/ai-assist/"],
  [/(^|\/)payloads\//, "payloads directory"],
  [/(^|\/)wordlists\//, "wordlists directory"],
  [/\.private\.[^/]+$/, "*.private.* file"],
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

// The background (pause-path) registry must stay empty: no public plugin runs on intercept.
const EMPTY_REGISTRY = /export const PLUGINS: readonly DarpanPlugin\[\] = \[\];/;

// The UI registry holds exactly the AI assist plugin, imported from plugins/ai-assist.
const UI_REGISTRY = /export const UI_PLUGINS: readonly DarpanUiPlugin\[\] = \[aiAssistPlugin\];/;
const AI_IMPORT = 'import { aiAssistPlugin } from "../../plugins/ai-assist";';
const PLUGIN_IMPORT = /from\s+["'][^"']*plugins\/[^"']*["']/g;

export function checkUiRegistry(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const imports = code.match(PLUGIN_IMPORT) ?? [];
  const ok =
    UI_REGISTRY.test(code) &&
    code.includes(AI_IMPORT) &&
    imports.length === 1 &&
    imports[0] === 'from "../../plugins/ai-assist"';
  return ok
    ? []
    : ["src/extensions/ui.ts: UI_PLUGINS must be exactly [aiAssistPlugin] from plugins/ai-assist"];
}

export function checkRegistry(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return EMPTY_REGISTRY.test(code)
    ? []
    : ["src/extensions/index.ts: PLUGINS must be an empty array"];
}

// The service worker never loads the AI plugin or the UI registry: provider calls stay in pages.
const BACKGROUND_FILE = /^src\/background\/.*\.(ts|tsx|js|mjs)$/;
const IMPORT_SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function forbiddenInBackground(file, spec) {
  if (spec === "@darpan-extensions-ui") return true;
  if (!spec.startsWith(".")) return false;
  const target = posix.normalize(posix.join(posix.dirname(file), spec));
  return target.startsWith("plugins/") || /^src\/extensions\/ui(\.tsx?)?$/.test(target);
}

export function checkBackgroundImports(file, text) {
  if (!BACKGROUND_FILE.test(file)) return [];
  for (const m of text.matchAll(IMPORT_SPEC)) {
    if (forbiddenInBackground(file, m[1] ?? "")) {
      return [`${file}: background code must not import plugins/ or the UI plugin registry`];
    }
  }
  return [];
}

export function checkManifest(manifest) {
  const problems = [];
  const perms = [...(manifest.permissions ?? [])].sort();
  if (JSON.stringify(perms) !== JSON.stringify([...PERMISSIONS].sort())) {
    problems.push(`manifest permissions must be exactly: ${PERMISSIONS.join(", ")}`);
  }
  for (const key of ["key", "host_permissions", "optional_permissions"]) {
    if (key in manifest) problems.push(`manifest must not declare "${key}"`);
  }
  if ("optional_host_permissions" in manifest) {
    const hosts = manifest.optional_host_permissions;
    const sorted = Array.isArray(hosts) ? [...hosts].sort() : null;
    if (JSON.stringify(sorted) !== JSON.stringify([...AI_PROVIDER_ORIGINS].sort())) {
      problems.push(
        `manifest optional_host_permissions must be exactly: ${AI_PROVIDER_ORIGINS.join(", ")}`,
      );
    }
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
    const text = readFileSync(abs(f), "utf8");
    problems.push(...checkText(f, text));
    problems.push(...checkBackgroundImports(f, text));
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
