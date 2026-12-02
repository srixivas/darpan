import type { HistorySummaryDto } from "../../shared/dto";

export type MethodKind = "get" | "post" | "put" | "delete" | "options" | "other";
export type StatusKind = "s2xx" | "s3xx" | "s4xx" | "s5xx" | "idle";
export type MimeKind =
  "json" | "html" | "js" | "css" | "image" | "font" | "xml" | "form" | "text" | "bin";

export function methodKind(method: string): MethodKind {
  switch (method.toUpperCase()) {
    case "GET":
      return "get";
    case "POST":
      return "post";
    case "PUT":
    case "PATCH":
      return "put";
    case "DELETE":
      return "delete";
    case "OPTIONS":
    case "HEAD":
      return "options";
    default:
      return "other";
  }
}

/** Failed, pending and informational (1xx) responses share the neutral grey. */
export function statusKind(e: Pick<HistorySummaryDto, "state" | "status">): StatusKind {
  if (e.state === "failed" || e.status === undefined) return "idle";
  const c = Math.floor(e.status / 100);
  return c >= 2 && c <= 5 ? (`s${c}xx` as StatusKind) : "idle";
}

export function mimeKind(mime: string | undefined): MimeKind {
  const m = (mime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("font/") || m.includes("font-") || m.includes("opentype")) return "font";
  if (m === "application/x-www-form-urlencoded" || m.startsWith("multipart/")) return "form";
  if (m.includes("json")) return "json";
  if (m === "text/html" || m === "application/xhtml+xml") return "html";
  if (m.includes("javascript") || m.includes("ecmascript")) return "js";
  if (m === "text/css") return "css";
  if (m.includes("xml")) return "xml";
  if (m.startsWith("text/")) return "text";
  return "bin";
}

const LABELS: Record<MimeKind, string> = {
  json: "json",
  html: "html",
  js: "js",
  css: "css",
  image: "img",
  font: "font",
  xml: "xml",
  form: "form",
  text: "text",
  bin: "bin",
};

export function mimeLabel(kind: MimeKind): string {
  return LABELS[kind];
}
