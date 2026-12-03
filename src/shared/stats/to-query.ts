import type { AuthColumn } from "./auth-grid";
import type { StatusClass } from "./types";

export type Facet =
  | { kind: "class"; value: StatusClass }
  | { kind: "auth"; authn: boolean; column: AuthColumn }
  | { kind: "code" | "host" | "method" | "mime"; value: string };

/** Quotes a value only when the filter lexer would otherwise split or misread it. */
function quote(value: string): string {
  if (!/[\s"]/.test(value)) return value;
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

/**
 * The History filter query that selects a chart segment, or null when none can (pending rows,
 * rows without a host or MIME type).
 */
export function queryFor(facet: Facet): string | null {
  switch (facet.kind) {
    case "class":
      if (facet.value === "failed") return "is:failed";
      return facet.value === "other" ? null : `status:${facet.value}`;
    case "auth": {
      const who = facet.authn ? "auth:yes" : "auth:no";
      return `${who} ${facet.column === "failed" ? "is:failed" : `status:${facet.column}`}`;
    }
    case "code":
      return /^\d{3}$/.test(facet.value) ? `status:${facet.value}` : null;
    case "host":
    case "method":
    case "mime":
      return facet.value === "" ? null : `${facet.kind}:${quote(facet.value)}`;
  }
}
