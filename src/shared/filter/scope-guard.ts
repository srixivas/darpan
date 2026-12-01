import { compileScope, type ResourceType, type Scope, type UrlRule } from "./scope";

export const MAX_RULES = 200;
export const MAX_RULE_PATTERN = 2000;
const MAX_METHODS = 50;

export const RESOURCE_TYPES = [
  "Document",
  "Stylesheet",
  "Image",
  "Media",
  "Font",
  "Script",
  "TextTrack",
  "XHR",
  "Fetch",
  "Prefetch",
  "EventSource",
  "WebSocket",
  "Manifest",
  "SignedExchange",
  "Ping",
  "CSPViolationReport",
  "Preflight",
  "Other",
] as const satisfies readonly ResourceType[];

// Fails to compile if ResourceType gains a member the list above lacks.
const exhaustive: Exclude<ResourceType, (typeof RESOURCE_TYPES)[number]> extends never
  ? true
  : never = true;
void exhaustive;

const SCOPE_KEYS = ["include", "exclude", "methods", "resourceTypes", "skipNoise"];
const RULE_KEYS = ["pattern", "regex"];
// RFC 9110 token, upper-case only: matches() compares against the upper-cased request method.
const METHOD = /^[!#$%&'*+.^_`|~0-9A-Z-]{1,32}$/;
const KNOWN_TYPES: ReadonlySet<string> = new Set(RESOURCE_TYPES);

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const hasExactly = (o: Record<string, unknown>, keys: string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};

const isRule = (v: unknown): v is UrlRule =>
  isPlain(v) &&
  hasExactly(v, RULE_KEYS) &&
  typeof v["pattern"] === "string" &&
  v["pattern"].length <= MAX_RULE_PATTERN &&
  typeof v["regex"] === "boolean";

const isRules = (v: unknown): v is UrlRule[] =>
  Array.isArray(v) && v.length <= MAX_RULES && v.every(isRule);

const isList = (v: unknown, max: number, ok: (s: string) => boolean): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((s) => typeof s === "string" && ok(s));

/** Strict check of a scope from an untrusted source (the UI port or storage). */
export function isScope(value: unknown): value is Scope {
  if (!isPlain(value) || !hasExactly(value, SCOPE_KEYS)) return false;
  const shaped =
    isRules(value["include"]) &&
    isRules(value["exclude"]) &&
    isList(value["methods"], MAX_METHODS, (m) => METHOD.test(m)) &&
    isList(value["resourceTypes"], RESOURCE_TYPES.length, (t) => KNOWN_TYPES.has(t)) &&
    typeof value["skipNoise"] === "boolean";
  return shaped && compileScope(value as Scope).ok;
}
