import type { HistorySummaryDto } from "../dto";
import type { KindKey } from "../kind/types";

/** The slice of a history row a query can see. A `HistorySummaryDto` satisfies it. */
export type FilterEntry = Pick<
  HistorySummaryDto,
  | "method"
  | "url"
  | "status"
  | "mimeType"
  | "state"
  | "flags"
  | "resourceType"
  | "hasBody"
  | "hasCookie"
  | "auth"
  | "kind"
  | "tabId"
  | "tabTitle"
> &
  Partial<Pick<HistorySummaryDto, "contextType">>;

export type HasKind = "params" | "body" | "cookie" | "mismatch" | "introspection";
/** GraphQL operation types a filter can name. */
export type GqlOp = "query" | "mutation" | "subscription";
/** Capture contexts a filter can name. */
export type CtxValue = "page" | "iframe" | "worker";
export type IsKind = "edited" | "intercepted" | "failed" | "preflight";

/** Inclusive status range. */
export type StatusRange = readonly [lo: number, hi: number];

export type Term =
  | { t: "text"; value: string }
  | { t: "regex"; source: string; re: RegExp }
  | { t: "host" | "path"; glob: string }
  | { t: "domain" | "mime"; value: string }
  | { t: "method"; methods: string[] }
  | { t: "status"; ranges: StatusRange[] }
  | { t: "has"; kind: HasKind }
  | { t: "is"; kind: IsKind }
  | { t: "auth"; state: "authn" | "unauthn" }
  | { t: "kind"; key: KindKey }
  | { t: "op"; op: GqlOp }
  | { t: "gql"; value: string }
  | { t: "tab"; id: number }
  | { t: "tab"; text: string }
  | { t: "ctx"; value: CtxValue }
  | { t: "scope" };

export type Node =
  Term | { t: "not"; item: Node } | { t: "and"; items: Node[] } | { t: "or"; items: Node[] };

/** `start` is inclusive and `end` exclusive, as offsets into the query string. */
export type FilterError = { message: string; start: number; end: number };

export type Predicate = (entry: FilterEntry) => boolean;

/** Outside answers the matcher needs. */
export type MatchEnv = {
  /** Answers `in:scope`. Without it that term is an error. */
  inScope?: Predicate;
  /**
   * Answers `re:` terms from outside (for a time-budgeted worker): `source` is the pattern and
   * `input` the capped URL text. `undefined` means not computed yet: the row matches nothing, negated or not, until answered.
   * Without it, patterns run inline.
   */
  regexTest?: (source: string, input: string) => boolean | undefined;
};

export type CompileOptions = MatchEnv;

export type CompileResult =
  { ok: true; ast: Node | null; matches: Predicate } | { ok: false; errors: FilterError[] };
