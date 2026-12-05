import type { FilterEntry, HasKind, MatchEnv, Node, Predicate, Term } from "./query-types";

/**
 * How much of the URL a `re:` term tests. Regexes can backtrack, so their input is bounded; every
 * other term sees the whole URL, because it runs in linear time.
 */
export const MAX_REGEX_INPUT = 256;

/** The part of a URL a `re:` term tests. */
export const regexInput = (url: string): string => url.slice(0, MAX_REGEX_INPUT);

/** Lazily derived views of one row, shared by every term. */
class Row {
  /** A `re:` answer was missing, so the row cannot be judged yet. */
  unknown = false;
  private lowerUrl: string | undefined;
  private parts: { host: string; hostname: string; path: string; query: boolean } | undefined;
  constructor(readonly e: FilterEntry) {}

  get url(): string {
    return (this.lowerUrl ??= this.e.url.toLowerCase());
  }

  get u(): { host: string; hostname: string; path: string; query: boolean } {
    if (this.parts) return this.parts;
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/.exec(this.url);
    const host = (m?.[1] ?? "").replace(/^[^@]*@/, "");
    const port = /:\d*$/.exec(host);
    return (this.parts = {
      host,
      hostname: port ? host.slice(0, port.index) : host,
      path: m?.[2] ?? this.url,
      query: (m?.[3]?.length ?? 0) > 1,
    });
  }
}

/** Compiles the AST once into a closure tree, so matching a row allocates only its `Row`. */
export function toPredicate(ast: Node | null, env: MatchEnv = {}): Predicate {
  if (ast === null) return () => true;
  const test = build(ast, env);
  return (e) => {
    const row = new Row(e);
    const hit = test(row);
    // Negation must not turn "no answer yet" into a match.
    return !row.unknown && hit;
  };
}

type RowTest = (r: Row) => boolean;

function build(n: Node, env: MatchEnv): RowTest {
  switch (n.t) {
    case "not": {
      const inner = build(n.item, env);
      return (r) => !inner(r);
    }
    case "and": {
      const parts = n.items.map((i) => build(i, env));
      return (r) => parts.every((p) => p(r));
    }
    case "or": {
      const parts = n.items.map((i) => build(i, env));
      return (r) => parts.some((p) => p(r));
    }
    default:
      return term(n, env);
  }
}

function term(t: Term, env: MatchEnv): RowTest {
  switch (t.t) {
    case "text":
      return (r) => r.url.includes(t.value);
    case "regex":
      // With `regexTest` the caller runs the pattern elsewhere (off the main thread, under a time
      // budget). A missing answer marks the row unknown, and unknown rows do not match.
      return env.regexTest
        ? (r) => {
            const v = env.regexTest?.(t.source, regexInput(r.e.url));
            if (v === undefined) r.unknown = true;
            return v === true;
          }
        : (r) => t.re.test(regexInput(r.e.url));
    case "host":
      return (r) => globMatch(t.glob, r.u.hostname) || globMatch(t.glob, r.u.host);
    case "domain":
      return (r) => r.u.hostname === t.value || r.u.hostname.endsWith(`.${t.value}`);
    case "path":
      return (r) => globMatch(`*${t.glob}*`, r.u.path);
    case "mime":
      return (r) => (r.e.mimeType ?? "").toLowerCase().includes(t.value);
    case "method":
      return (r) => t.methods.includes(r.e.method.toUpperCase());
    case "status":
      return (r) => {
        const s = r.e.status;
        return s !== undefined && t.ranges.some(([lo, hi]) => s >= lo && s <= hi);
      };
    case "has":
      return hasTest(t.kind);
    case "kind":
      return (r) => r.e.kind?.req === t.key || r.e.kind?.res === t.key;
    case "op":
      return (r) => r.e.kind?.gql?.op === t.op;
    case "gql":
      return (r) => r.e.kind?.gql?.name?.toLowerCase().includes(t.value) === true;
    case "tab":
      // A number names the tab id; anything else (or a number-only title) matches the title text.
      return (r) =>
        (t.id !== undefined && r.e.tabId === t.id) ||
        (r.e.tabTitle?.toLowerCase().includes(t.text) ?? false);
    case "ctx":
      return (r) => r.e.contextType === t.value;
    case "auth":
      // Rows without a classification (older data) count as unauthn.
      return (r) => (r.e.auth?.state ?? "unauthn") === t.state;
    case "is":
      return isTest(t.kind);
    case "scope":
      return (r) => env.inScope?.(r.e) ?? false;
  }
}

function hasTest(kind: HasKind): RowTest {
  switch (kind) {
    case "params":
      return (r) => r.u.query;
    case "body":
      return (r) => r.e.hasBody === true;
    case "cookie":
      return (r) => r.e.hasCookie === true;
    case "mismatch":
      return (r) => r.e.kind?.mismatch !== undefined;
    case "introspection":
      return (r) => r.e.kind?.gql?.introspection === true;
  }
}

function isTest(kind: "edited" | "intercepted" | "failed" | "preflight"): RowTest {
  switch (kind) {
    case "edited":
      return (r) => !!r.e.flags.edited || !!r.e.flags.responseEdited;
    case "intercepted":
      return (r) => !!r.e.flags.intercepted;
    case "failed":
      return (r) => r.e.state === "failed";
    case "preflight":
      return (r) => r.e.flags.preflight;
  }
}

/** Whole-string match where `*` is any run of characters. Greedy with one backtrack point: O(n*m) worst case, no RegExp. */
export function globMatch(pattern: string, s: string): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let mark = 0;
  while (i < s.length) {
    if (p < pattern.length && pattern[p] === "*") {
      star = p++;
      mark = i;
    } else if (p < pattern.length && pattern[p] === s[i]) {
      p++;
      i++;
    } else if (star >= 0) {
      p = star + 1;
      i = ++mark;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}
