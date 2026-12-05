import { regexRisk } from "./regex-safety";
import { KIND_KEYS, type KindKey } from "../kind/types";
import type {
  CtxValue,
  FilterError,
  GqlOp,
  HasKind,
  IsKind,
  StatusRange,
  Term,
} from "./query-types";
import type { Token } from "./query-lex";

/** Few enough repeating quantifiers that matching a capped field stays polynomial and small. */
const MAX_REGEX_REPEATS = 3;
/** Bounds the worst case of wildcard matching. */
const MAX_GLOB_CHARS = 128;
const IS_KINDS: readonly IsKind[] = ["edited", "intercepted", "failed", "preflight"];
export const HAS_KINDS: readonly string[] = [
  "params",
  "body",
  "cookie",
  "mismatch",
  "introspection",
];
export const GQL_OPS: readonly GqlOp[] = ["query", "mutation", "subscription"];
export const CTX_VALUES: readonly CtxValue[] = ["page", "iframe", "worker"];
export const KIND_FILTER_VALUES: readonly string[] = KIND_KEYS;

type Built = { term: Term } | { error: string };

const fail = (error: string): Built => ({ error });

/** Validates one token and turns it into a typed term. */
export function buildTerm(tok: Token, inScopeAvailable: boolean): Built {
  if (tok.kind === "text") return { term: { t: "text", value: tok.value.toLowerCase() } };
  const v = tok.value;
  if (v === "") return fail(`Missing value after "${tok.key}:"`);
  if ((tok.key === "host" || tok.key === "path") && v.length > MAX_GLOB_CHARS) {
    return fail(`Pattern is longer than ${MAX_GLOB_CHARS} characters`);
  }
  switch (tok.key) {
    case "host":
    case "path":
      return { term: { t: tok.key, glob: v.toLowerCase() } };
    case "domain":
      return { term: { t: "domain", value: v.toLowerCase().replace(/^\.+/, "") } };
    case "re":
      return buildRegex(v);
    case "mime":
      return { term: { t: "mime", value: v.toLowerCase() } };
    case "method":
      return { term: { t: "method", methods: v.toUpperCase().split(",").filter(Boolean) } };
    case "status":
      return buildStatus(v);
    case "has":
      return buildHas(v.toLowerCase());
    case "auth":
      return buildAuth(v.toLowerCase());
    case "kind":
      return buildKind(v.toLowerCase());
    case "op":
      return buildOp(v.toLowerCase());
    case "tab":
      // Bare digits name a tab id and nothing else; quote them ("2017") to search titles.
      return /^\d+$/.test(v) && !tok.quoted
        ? { term: { t: "tab", id: Number(v) } }
        : { term: { t: "tab", text: v.toLowerCase() } };
    case "ctx":
      return buildCtx(v.toLowerCase());
    case "gql":
      return { term: { t: "gql", value: v.toLowerCase() } };
    case "is": {
      const kind = v.toLowerCase();
      return (IS_KINDS as readonly string[]).includes(kind)
        ? { term: { t: "is", kind: kind as IsKind } }
        : fail(`Unknown "is:" value "${clip(v)}". Use ${IS_KINDS.join(", ")}`);
    }
    default:
      return v.toLowerCase() === "scope"
        ? inScopeAvailable
          ? { term: { t: "scope" } }
          : fail("in:scope is not available here")
        : fail(`Unknown "in:" value "${clip(v)}". Use scope`);
  }
}

function buildRegex(source: string): Built {
  const risk = regexRisk(source, MAX_REGEX_REPEATS);
  if (risk !== null) return fail(`Regex ${risk}`);
  try {
    return { term: { t: "regex", source, re: new RegExp(source, "i") } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Invalid regex");
  }
}

const AUTH_VALUES: Readonly<Record<string, "authn" | "unauthn">> = {
  yes: "authn",
  authn: "authn",
  no: "unauthn",
  unauthn: "unauthn",
};
export const AUTH_FILTER_VALUES: readonly string[] = Object.keys(AUTH_VALUES);

function buildAuth(value: string): Built {
  const state = AUTH_VALUES[value];
  return state === undefined
    ? fail(`Unknown "auth:" value "${clip(value)}". Use ${AUTH_FILTER_VALUES.join(", ")}`)
    : { term: { t: "auth", state } };
}

function buildKind(value: string): Built {
  return KIND_FILTER_VALUES.includes(value)
    ? { term: { t: "kind", key: value as KindKey } }
    : fail(`Unknown "kind:" value "${clip(value)}". Use ${KIND_FILTER_VALUES.join(", ")}`);
}

function buildOp(value: string): Built {
  return (GQL_OPS as readonly string[]).includes(value)
    ? { term: { t: "op", op: value as GqlOp } }
    : fail(`Unknown "op:" value "${clip(value)}". Use ${GQL_OPS.join(", ")}`);
}

function buildCtx(value: string): Built {
  return (CTX_VALUES as readonly string[]).includes(value)
    ? { term: { t: "ctx", value: value as CtxValue } }
    : fail(`Unknown "ctx:" value "${clip(value)}". Use ${CTX_VALUES.join(", ")}`);
}

function buildHas(kind: string): Built {
  return HAS_KINDS.includes(kind)
    ? { term: { t: "has", kind: kind as HasKind } }
    : fail(`Unknown "has:" value "${clip(kind)}". Use ${HAS_KINDS.join(", ")}`);
}

function buildStatus(v: string): Built {
  const ranges: StatusRange[] = [];
  for (const part of v.split(",")) {
    const cls = /^([1-5])xx$/i.exec(part);
    const range = /^(\d{3})(?:-(\d{3}))?$/.exec(part);
    if (cls) ranges.push([Number(cls[1]) * 100, Number(cls[1]) * 100 + 99]);
    else if (range) {
      const lo = Number(range[1]);
      const hi = range[2] === undefined ? lo : Number(range[2]);
      if (lo > hi) return fail(`Status range "${part}" runs backwards`);
      ranges.push([lo, hi]);
    } else return fail(`Bad status "${clip(part)}". Use 404, 4xx or 200-299`);
  }
  return { term: { t: "status", ranges } };
}

const clip = (s: string): string => (s.length > 40 ? `${s.slice(0, 40)}...` : s);

export const errorAt = (tok: Token, message: string): FilterError => ({
  message,
  start: tok.start,
  end: tok.end,
});
