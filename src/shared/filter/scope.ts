import { regexRisk } from "./regex-safety";

export type ResourceType =
  | "Document"
  | "Stylesheet"
  | "Image"
  | "Media"
  | "Font"
  | "Script"
  | "TextTrack"
  | "XHR"
  | "Fetch"
  | "Prefetch"
  | "EventSource"
  | "WebSocket"
  | "Manifest"
  | "SignedExchange"
  | "Ping"
  | "CSPViolationReport"
  | "Preflight"
  | "Other";

/** `pattern` is a case-insensitive substring, or a JS regex source when `regex` is true. */
export type UrlRule = { pattern: string; regex: boolean };

export type Scope = {
  /** Empty = everything. */
  include: UrlRule[];
  exclude: UrlRule[];
  /** Upper-case; empty = all. */
  methods: string[];
  /** Empty = all (minus noise when skipNoise). */
  resourceTypes: ResourceType[];
  /** Skip NOISE_TYPES and chrome-extension:, data:, blob: URLs. */
  skipNoise: boolean;
};

export type FetchPattern = {
  urlPattern?: string;
  resourceType?: ResourceType;
  requestStage: "Request" | "Response";
};

export const DEFAULT_SCOPE: Scope = {
  include: [],
  exclude: [],
  methods: [],
  resourceTypes: [],
  skipNoise: true,
};

export const NOISE_TYPES: readonly ResourceType[] = ["Image", "Font", "Stylesheet", "Media"];

const NOISE_SCHEME = /^(chrome-extension|data|blob):/i;
/**
 * Limits the input a rule sees. This only bounds the cost of a safe regex; catastrophic shapes are
 * rejected by `regexRisk` and never run.
 */
const MAX_TESTED_URL = 2 * 1024;
/** How much of a rejected pattern an error message quotes. */
const QUOTED_CHARS = 60;

// Scopes are treated as immutable: compiled rules are cached by object identity, so edits must
// create a new Scope object.
type Compiled = { include: (RegExp | null)[]; exclude: (RegExp | null)[] };
const cache = new WeakMap<Scope, Compiled>();

function compileRule(rule: UrlRule): RegExp | null {
  if (rule.regex && regexRisk(rule.pattern) !== null) return null;
  try {
    return new RegExp(rule.regex ? rule.pattern : escapeRegex(rule.pattern), "i");
  } catch {
    return null;
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compiled(scope: Scope): Compiled {
  let c = cache.get(scope);
  if (!c) {
    c = { include: scope.include.map(compileRule), exclude: scope.exclude.map(compileRule) };
    cache.set(scope, c);
  }
  return c;
}

function quoted(pattern: string): string {
  return pattern.length > QUOTED_CHARS ? `${pattern.slice(0, QUOTED_CHARS)}…` : pattern;
}

/** Why a regex rule can't be used, or null. */
function ruleError(pattern: string): string | null {
  const risk = regexRisk(pattern);
  if (risk !== null) return `pattern ${risk}`;
  try {
    new RegExp(pattern, "i");
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function compileScope(scope: Scope): { ok: true } | { ok: false; error: string } {
  for (const rule of [...scope.include, ...scope.exclude]) {
    if (!rule.regex) continue;
    const why = ruleError(rule.pattern);
    if (why !== null)
      return { ok: false, error: `Invalid regex "${quoted(rule.pattern)}": ${why}` };
  }
  return { ok: true };
}

export function matches(
  scope: Scope,
  req: { url: string; method: string; resourceType: string },
): boolean {
  if (scope.methods.length > 0 && !scope.methods.includes(req.method.toUpperCase())) return false;
  if (scope.resourceTypes.length > 0) {
    if (!(scope.resourceTypes as readonly string[]).includes(req.resourceType)) return false;
  } else if (scope.skipNoise && (NOISE_TYPES as readonly string[]).includes(req.resourceType)) {
    return false;
  }
  if (scope.skipNoise && NOISE_SCHEME.test(req.url)) return false;

  const url = req.url.slice(0, MAX_TESTED_URL);
  const { include, exclude } = compiled(scope);
  // An invalid rule (null) never matches, so a bad include hides everything and a bad exclude nothing.
  if (exclude.some((r) => r?.test(url))) return false;
  return include.length === 0 || include.some((r) => r?.test(url));
}

export function patternsFor(scope: Scope, stage: "Request" | "Response"): FetchPattern[] {
  // With no explicit types a single wildcard is used: per-type lists would miss resource types added
  // by newer Chrome versions. matches() + skipNoise let the engine auto-continue noise.
  if (scope.resourceTypes.length === 0) return [{ urlPattern: "*", requestStage: stage }];
  return scope.resourceTypes.map((resourceType) => ({
    urlPattern: "*",
    resourceType,
    requestStage: stage,
  }));
}

export function isPreflight(req: { method: string; headers: Record<string, string> }): boolean {
  return (
    req.method.toUpperCase() === "OPTIONS" &&
    Object.keys(req.headers).some((k) => k.toLowerCase() === "access-control-request-method")
  );
}

/**
 * Seeds a scope restricted to the origin's host (including port if present) for http(s) URLs.
 * Returns undefined for non-http(s) or unparseable URLs.
 */
export function seedScopeForOrigin(url: string): Scope | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (!parsed.host) return undefined;
  return {
    ...DEFAULT_SCOPE,
    include: [{ pattern: `^https?://${escapeRegex(parsed.host)}/`, regex: true }],
  };
}
