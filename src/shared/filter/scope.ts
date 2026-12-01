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
 * Limits the input a rule sees. This only bounds linear-time cost; it does not make a catastrophic
 * regex safe, which is why compileScope also rejects the obvious nested-quantifier shapes.
 */
const MAX_TESTED_URL = 2 * 1024;
const NESTED_QUANTIFIER = /\([^)]*[+*][^)]*\)[+*{]/;

// Scopes are treated as immutable: compiled rules are cached by object identity, so edits must
// create a new Scope object.
type Compiled = { include: (RegExp | null)[]; exclude: (RegExp | null)[] };
const cache = new WeakMap<Scope, Compiled>();

function compileRule(rule: UrlRule): RegExp | null {
  if (rule.regex && NESTED_QUANTIFIER.test(rule.pattern)) return null;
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

export function compileScope(scope: Scope): { ok: true } | { ok: false; error: string } {
  for (const rule of [...scope.include, ...scope.exclude]) {
    if (!rule.regex) continue;
    if (NESTED_QUANTIFIER.test(rule.pattern)) {
      return {
        ok: false,
        error: `Invalid regex "${rule.pattern}": pattern may be too slow (nested quantifier)`,
      };
    }
    try {
      new RegExp(rule.pattern, "i");
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      return { ok: false, error: `Invalid regex "${rule.pattern}": ${why}` };
    }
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
