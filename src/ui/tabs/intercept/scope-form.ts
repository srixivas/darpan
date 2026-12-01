import { isScope } from "../../../shared/filter/scope-guard";
import {
  compileScope,
  type ResourceType,
  type Scope,
  type UrlRule,
} from "../../../shared/filter/scope";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const SCOPE_TYPE_CHIPS: readonly ResourceType[] = [
  "Document",
  "XHR",
  "Fetch",
  "Script",
  "Stylesheet",
  "Image",
  "Font",
  "Media",
  "WebSocket",
  "Other",
];

/** The editable shape of a Scope: one rule per line, one regex flag per list. */
export type ScopeForm = {
  includeText: string;
  includeRegex: boolean;
  excludeText: string;
  excludeRegex: boolean;
  methods: string[];
  resourceTypes: ResourceType[];
  skipNoise: boolean;
};

const toText = (rules: UrlRule[]): string => rules.map((r) => r.pattern).join("\n");
const toRules = (text: string, regex: boolean): UrlRule[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .map((pattern) => ({ pattern, regex }));

export function scopeToForm(scope: Scope): ScopeForm {
  return {
    includeText: toText(scope.include),
    includeRegex: scope.include.some((r) => r.regex),
    excludeText: toText(scope.exclude),
    excludeRegex: scope.exclude.some((r) => r.regex),
    methods: [...scope.methods],
    resourceTypes: [...scope.resourceTypes],
    skipNoise: scope.skipNoise,
  };
}

export function buildScope(form: ScopeForm): Scope {
  return {
    include: toRules(form.includeText, form.includeRegex),
    exclude: toRules(form.excludeText, form.excludeRegex),
    methods: [...form.methods],
    resourceTypes: [...form.resourceTypes],
    skipNoise: form.skipNoise,
  };
}

/**
 * Mirrors what the background accepts: regexes must compile, and the scope must also pass the
 * protocol guard (pattern length, rule count, method tokens), or the message would be dropped.
 */
export function validateForm(form: ScopeForm): string | null {
  const scope = buildScope(form);
  const result = compileScope(scope);
  if (!result.ok) return result.error;
  return isScope(scope)
    ? null
    : "Scope rejected: too many rules, a pattern over 2000 characters, or an invalid method";
}
