import type { HistorySummaryDto } from "../dto";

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
>;

export type HasKind = "params" | "body" | "cookie";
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
  | { t: "scope" };

export type Node =
  Term | { t: "not"; item: Node } | { t: "and"; items: Node[] } | { t: "or"; items: Node[] };

/** `start` is inclusive and `end` exclusive, as offsets into the query string. */
export type FilterError = { message: string; start: number; end: number };

export type Predicate = (entry: FilterEntry) => boolean;

export type CompileOptions = {
  /** Answers `in:scope`. Without it that term is an error. */
  inScope?: Predicate;
};

export type CompileResult =
  { ok: true; ast: Node | null; matches: Predicate } | { ok: false; errors: FilterError[] };
