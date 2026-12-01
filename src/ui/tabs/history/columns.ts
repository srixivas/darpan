import type { HistorySummaryDto } from "../../../shared/dto";

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatBytes(n: number | undefined): string {
  if (n === undefined) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined) return "";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function splitUrl(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.host, path: u.pathname + u.search };
  } catch {
    return { host: "", path: url };
  }
}

export type StatusClass = "pending" | "failed" | "s1xx" | "s2xx" | "s3xx" | "s4xx" | "s5xx";

export function statusClass(e: Pick<HistorySummaryDto, "state" | "status">): StatusClass {
  if (e.state === "failed") return "failed";
  if (e.status === undefined) return "pending";
  const c = Math.floor(e.status / 100);
  return c >= 2 && c <= 5 ? (`s${c}xx` as StatusClass) : "s1xx";
}
