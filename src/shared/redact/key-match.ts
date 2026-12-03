import type { CredentialRules } from "../credentials";

export type KeyKind = "header" | "param";

// Short words must match whole, otherwise "pass" would hide "passive" and "sig" would hide "design".
const EXACT_WORDS: ReadonlySet<string> = new Set([
  "auth",
  "pass",
  "pwd",
  "sid",
  "jwt",
  "otp",
  "sig",
  "csrf",
  "xsrf",
]);

// Longer words also match inside a joined lowercase name such as "accesstoken" or "newpassword".
const CONTAINED_WORDS: readonly string[] = [
  "authorization",
  "token",
  "secret",
  "password",
  "passwd",
  "session",
  "credential",
  "cookie",
  "bearer",
  "signature",
  "csrf",
  "xsrf",
];

// "key" alone is too common (Idempotency-Key, Sec-WebSocket-Key); it counts beside one of these.
const KEY_COMPANIONS: ReadonlySet<string> = new Set(["api", "access", "secret", "private"]);

/** Lowercase words of a name: camelCase and `- _ .` and other non-alphanumerics all separate. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
}

function wordsAreSecret(words: readonly string[]): boolean {
  for (const w of words) if (EXACT_WORDS.has(w)) return true;
  // Joined too, so odd casing such as "aUtHoRiZaTiOn" cannot hide a credential word.
  const joined = words.join("");
  if (CONTAINED_WORDS.some((c) => joined.includes(c))) return true;
  // Only as a suffix: "xapikeyboard" must not match.
  if (joined.endsWith("apikey")) return true;
  return words.includes("key") && words.some((w) => KEY_COMPANIONS.has(w));
}

const listed = (list: readonly string[], lower: string): boolean =>
  list.some((e) => e.trim().toLowerCase() === lower);

/** True when a header, query parameter or body key name looks like it carries a credential. */
export function isSecretKey(
  name: string,
  rules?: CredentialRules,
  kind: KeyKind = "param",
): boolean {
  const lower = name.trim().toLowerCase();
  if (lower === "") return false;
  if (rules) {
    const excluded = kind === "header" ? rules.excludedHeaders : rules.excludedParams;
    const extra = kind === "header" ? rules.extraHeaders : rules.extraParams;
    if (listed(excluded, lower)) return false;
    if (listed(extra, lower)) return true;
  }
  return wordsAreSecret(nameWords(name));
}

/** Cheap scan of free text: does any credential-looking word appear? Used to fail closed. */
export function hasSecretWord(text: string): boolean {
  return wordsAreSecret(nameWords(text));
}
