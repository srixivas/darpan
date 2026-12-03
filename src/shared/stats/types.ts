import type { HistorySummaryDto } from "../dto";
import type { AuthStats } from "./auth-grid";
import type { KindStats } from "./kind-stats";

/** The slice of a history row the aggregator reads. */
export type StatsEntry = Pick<
  HistorySummaryDto,
  | "id"
  | "startedAt"
  | "durationMs"
  | "state"
  | "status"
  | "method"
  | "url"
  | "mimeType"
  | "auth"
  | "kind"
>;

/** `other` is anything still pending or informational (1xx). */
export const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "failed", "other"] as const;
export type StatusClass = (typeof STATUS_CLASSES)[number];

export type Counted = { key: string; count: number };

export type TimeBin = {
  /** Start of the bin, epoch ms. */
  start: number;
  /** Requests per status class, in `STATUS_CLASSES` order. */
  counts: readonly number[];
};

export type StatsSnapshot = {
  /** Requests seen this session (not lowered by History eviction). */
  total: number;
  /** Rows still held, which the breakdowns describe. */
  window: number;
  /** Mean requests per second over the last few seconds. */
  rate: number;
  /** 4xx, 5xx and failed requests. */
  errors: number;
  status5xx: number;
  count429: number;
  /** Start time of the most recent 429, or null when there was none. */
  last429At: number | null;
  /** Approximate latency in ms, null until a request has a duration. */
  p50: number | null;
  p95: number | null;
  byClass: readonly number[];
  /** Authn / unauthn totals and the auth x status cross-tab (session totals). */
  auth: AuthStats;
  /** Request/response kinds, GraphQL operations and mismatches (session totals). */
  kinds: KindStats;
  hosts: Counted[];
  methods: Counted[];
  codes: Counted[];
  mimes: Counted[];
};
