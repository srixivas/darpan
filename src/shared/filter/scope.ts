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

const ALL_TYPES: readonly ResourceType[] = [
  "Document", "Stylesheet", "Image", "Media", "Font", "Script", "TextTrack", "XHR", "Fetch",
  "Prefetch", "EventSource", "WebSocket", "Manifest", "SignedExchange", "Ping",
  "CSPViolationReport", "Preflight", "Other",
]; // prettier-ignore

const NOISE_SCHEME = /^(chrome-extension|data|blob):/i;
/** Bounds the work a catastrophic regex can do on a hostile URL. */
const MAX_TESTED_URL = 8 * 1024;

type Compiled = { include: (RegExp | null)[]; exclude: (RegExp | null)[] };
const cache = new WeakMap<Scope, Compiled>();

function compileRule(rule: UrlRule): RegExp | null {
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
  if (scope.resourceTypes.length === 0 && !scope.skipNoise) {
    return [{ urlPattern: "*", requestStage: stage }];
  }
  // Preflights are auto-continued, so excluding them here saves round trips.
  const types =
    scope.resourceTypes.length > 0
      ? scope.resourceTypes
      : ALL_TYPES.filter((t) => t !== "Preflight" && !NOISE_TYPES.includes(t));
  return types.map((resourceType) => ({ urlPattern: "*", resourceType, requestStage: stage }));
}

export function isPreflight(req: { method: string; headers: Record<string, string> }): boolean {
  return (
    req.method.toUpperCase() === "OPTIONS" &&
    Object.keys(req.headers).some((k) => k.toLowerCase() === "access-control-request-method")
  );
}
