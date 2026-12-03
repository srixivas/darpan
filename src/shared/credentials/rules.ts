import type { CredentialKind, CredentialRules } from "./types";

const MAX_RULE_ENTRIES = 500;

export const DEFAULT_CREDENTIAL_RULES: CredentialRules = {
  extraHeaders: [],
  excludedHeaders: [],
  extraParams: [],
  excludedParams: [],
};

const EXACT_HEADER_KINDS: ReadonlyMap<string, CredentialKind> = new Map([
  ["cookie", "cookie"],
  ["set-cookie", "set-cookie"],
  ["authorization", "bearer"],
  ["proxy-authorization", "bearer"],
  ["x-api-key", "api-key"],
  ["x-auth-token", "token"],
  ["x-csrf-token", "csrf"],
  ["x-xsrf-token", "csrf"],
]);

const NON_CREDENTIAL_HEADERS: ReadonlySet<string> = new Set([
  "www-authenticate",
  "proxy-authenticate",
  "sec-websocket-key",
  "idempotency-key",
  "public-key-pins",
  "public-key-pins-report-only",
]);

const HEADER_SUBSTRINGS: ReadonlyArray<{ pattern: string; kind: CredentialKind }> = [
  { pattern: "csrf", kind: "csrf" },
  { pattern: "xsrf", kind: "csrf" },
  { pattern: "jwt", kind: "jwt" },
  { pattern: "session", kind: "session" },
  { pattern: "secret", kind: "secret" },
  { pattern: "credential", kind: "secret" },
  { pattern: "key", kind: "api-key" },
  { pattern: "token", kind: "token" },
  { pattern: "auth", kind: "token" },
];

const EXACT_PARAM_KINDS: ReadonlyMap<string, CredentialKind> = new Map([
  ["token", "token"],
  ["access_token", "token"],
  ["id_token", "token"],
  ["refresh_token", "token"],
  ["api_key", "api-key"],
  ["apikey", "api-key"],
  ["session", "session"],
  ["session_id", "session"],
  ["sid", "session"],
  ["csrf", "csrf"],
  ["csrf_token", "csrf"],
  ["xsrf", "csrf"],
  ["xsrf_token", "csrf"],
  ["password", "password"],
  ["passwd", "password"],
  ["secret", "secret"],
  ["auth", "token"],
  ["jwt", "jwt"],
]);

const PARAM_SUBSTRINGS: ReadonlyArray<{ pattern: string; kind: CredentialKind }> = [
  { pattern: "csrf", kind: "csrf" },
  { pattern: "xsrf", kind: "csrf" },
  { pattern: "password", kind: "password" },
  { pattern: "passwd", kind: "password" },
  { pattern: "passphrase", kind: "password" },
  { pattern: "jwt", kind: "jwt" },
  { pattern: "session", kind: "session" },
  { pattern: "api_key", kind: "api-key" },
  { pattern: "api-key", kind: "api-key" },
  { pattern: "apikey", kind: "api-key" },
  { pattern: "access_key", kind: "api-key" },
  { pattern: "secret", kind: "secret" },
  { pattern: "token", kind: "token" },
];

function normalizeRuleList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const normalized = item.trim().toLowerCase();
    if (normalized === "" || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= MAX_RULE_ENTRIES) break;
  }
  return out;
}

/** Validates and normalizes persisted credential matching rules into lowercase deduplicated lists. */
export function normalizeCredentialRules(input: unknown): CredentialRules {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return {
      extraHeaders: [],
      excludedHeaders: [],
      extraParams: [],
      excludedParams: [],
    };
  }
  const obj = input as Record<string, unknown>;
  return {
    extraHeaders: normalizeRuleList(obj.extraHeaders),
    excludedHeaders: normalizeRuleList(obj.excludedHeaders),
    extraParams: normalizeRuleList(obj.extraParams),
    excludedParams: normalizeRuleList(obj.excludedParams),
  };
}

function hasNormalizedMatch(list: readonly string[], lowerName: string): boolean {
  for (const entry of list) {
    if (entry.trim().toLowerCase() === lowerName) return true;
  }
  return false;
}

function inferKindFromSubstrings(
  lowerName: string,
  patterns: ReadonlyArray<{ pattern: string; kind: CredentialKind }>,
): CredentialKind | null {
  for (const entry of patterns) {
    if (lowerName.includes(entry.pattern)) return entry.kind;
  }
  return null;
}

/** Returns true when a lowercase header name is explicitly excluded by the rules. */
export function isHeaderExcluded(lowerName: string, rules: CredentialRules): boolean {
  const name = lowerName.trim().toLowerCase();
  if (name === "") return false;
  return hasNormalizedMatch(rules.excludedHeaders, name);
}

/** Returns true when a lowercase parameter name is explicitly excluded by the rules. */
export function isParamExcluded(lowerName: string, rules: CredentialRules): boolean {
  const name = lowerName.trim().toLowerCase();
  if (name === "") return false;
  return hasNormalizedMatch(rules.excludedParams, name);
}

/** Classifies a lowercase HTTP header name as a credential kind, or null if not matched/excluded. */
export function classifyHeaderCredential(
  lowerName: string,
  rules: CredentialRules,
): CredentialKind | null {
  const name = lowerName.trim().toLowerCase();
  if (name === "" || isHeaderExcluded(name, rules)) return null;

  if (NON_CREDENTIAL_HEADERS.has(name)) {
    return hasNormalizedMatch(rules.extraHeaders, name) ? "token" : null;
  }

  const exact = EXACT_HEADER_KINDS.get(name);
  if (exact !== undefined) return exact;

  const sub = inferKindFromSubstrings(name, HEADER_SUBSTRINGS);
  if (sub !== null) return sub;

  if (hasNormalizedMatch(rules.extraHeaders, name)) return "token";
  return null;
}

/** Classifies a lowercase HTTP parameter name as a credential kind, or null if not matched/excluded. */
export function classifyParamCredential(
  lowerName: string,
  rules: CredentialRules,
): CredentialKind | null {
  const name = lowerName.trim().toLowerCase();
  if (name === "" || isParamExcluded(name, rules)) return null;

  const exact = EXACT_PARAM_KINDS.get(name);
  if (exact !== undefined) return exact;

  const sub = inferKindFromSubstrings(name, PARAM_SUBSTRINGS);
  if (sub !== null) return sub;

  if (hasNormalizedMatch(rules.extraParams, name)) return "token";
  return null;
}
