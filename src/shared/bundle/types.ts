import type { Header } from "../http/types";
import type { LlmExchange } from "../llm";
import type { Envelope } from "./envelope";

export const BUNDLE_FORMAT = "darpan-bundle";
export const BUNDLE_VERSION = 1;

/** One captured exchange offered for export. */
export type BundleInput = LlmExchange & {
  /** Epoch ms the request started. */
  startedAt?: number;
  /** True for an incognito tab; absent means unknown. Anything but `false` is never exported. */
  incognito?: boolean;
};

export type OmitReason = "binary" | "truncated" | "unavailable";

export type BundleBody =
  /** Redacted text, base64 of its UTF-8 bytes. */
  | { encoding: "base64"; data: string; bytes: number }
  /** Not inlined: `bytes` is the original size when known. */
  | { omitted: OmitReason; bytes?: number; reason?: string };

export type BundleRequest = {
  method: string;
  url: string;
  httpVersion: string;
  headers: Header[];
  body?: BundleBody;
};

export type BundleResponse = {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: Header[];
  body?: BundleBody;
};

export type BundleEntry = {
  index: number;
  startedAt?: number;
  durationMs?: number;
  request: BundleRequest;
  response?: BundleResponse;
  error?: string;
};

export type BundleSummary = {
  entries: number;
  /** Bodies left out because they were binary, truncated or unavailable. */
  bodiesOmitted: number;
  /** Malformed headers dropped, never emitted raw. */
  headersOmitted: number;
  /** Bodies a later "Load body" could fetch (not loaded, evicted, too large); also in bodiesOmitted. */
  bodiesNotLoaded: number;
  /** Entries left out because their tab was incognito or its state is unknown. */
  excludedIncognitoOrUnknown: number;
  /** Distinct secret values replaced by placeholders. */
  secretsRedacted: number;
};

export type Bundle = Envelope<typeof BUNDLE_FORMAT> & {
  /** Always true: there is no raw export. */
  redacted: true;
  summary: BundleSummary;
  entries: BundleEntry[];
};
