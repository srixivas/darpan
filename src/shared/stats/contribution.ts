import { kindContribution, type KindContribution } from "./kind-stats";
import { latencyBucket } from "./latency";
import type { StatsEntry } from "./types";

/** What one history row adds to the totals; kept so a later change can take exactly that back out. */
export type Contribution = {
  /** Timeline second, or NO_SLOT. */
  sec: number;
  /** Index into STATUS_CLASSES. */
  cls: number;
  host: string;
  method: string;
  /** Status code as text, empty when there is none. */
  code: string;
  /** MIME type without parameters, empty when unknown. */
  mime: string;
  /** Latency bucket, or -1 without a duration. */
  lat: number;
  /** Start time when the response was a 429. */
  at429: number | null;
  startedAt: number;
  /** 0 for authn, 1 for unauthn (index into AUTH_ROWS). */
  auth: 0 | 1;
  kind: KindContribution;
};

const HOST = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i;
const MAX_KEY = 200;

export function hostOf(url: string): string {
  const m = HOST.exec(url);
  const host = m?.[1]?.replace(/^[^@]*@/, "") ?? "";
  return host.toLowerCase().slice(0, MAX_KEY);
}

export function mimeOf(mimeType: string | undefined): string {
  return (mimeType ?? "").split(";")[0]?.trim().toLowerCase().slice(0, MAX_KEY) ?? "";
}

export function classIndex(e: Pick<StatsEntry, "state" | "status">): number {
  if (e.state === "failed") return 4;
  if (e.status === undefined) return 5;
  const c = Math.floor(e.status / 100);
  return c >= 2 && c <= 5 ? c - 2 : 5;
}

export function contribution(e: StatsEntry, sec: number): Contribution {
  const hasStatus = e.state !== "failed" && e.status !== undefined;
  return {
    sec,
    cls: classIndex(e),
    host: hostOf(e.url),
    method: e.method.toUpperCase().slice(0, 32),
    code: hasStatus ? String(e.status) : "",
    mime: mimeOf(e.mimeType),
    lat: e.durationMs === undefined ? -1 : latencyBucket(e.durationMs),
    at429: e.state !== "failed" && e.status === 429 ? e.startedAt : null,
    startedAt: e.startedAt,
    auth: e.auth?.state === "authn" ? 0 : 1,
    kind: kindContribution(e.kind),
  };
}
