import {
  compileScope,
  type ResourceType,
  type Scope,
  type UrlRule,
} from "../../../shared/filter/scope";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export const RESOURCE_TYPES: readonly ResourceType[] = [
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

/** The same check the background applies, so a scope shown as valid is never rejected there. */
export function validateForm(form: ScopeForm): string | null {
  const result = compileScope(buildScope(form));
  return result.ok ? null : result.error;
}
