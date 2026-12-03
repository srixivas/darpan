import { isRecord } from "./body";
import type { GraphqlResponseInfo } from "./types";

const MAX_BATCH_PROBE = 50;

interface Shape {
  hasErrors: boolean;
  /** Shape alone (errors plus data/extensions) is distinctive enough without a hint. */
  strong: boolean;
}

function shape(v: unknown): Shape | null {
  if (!isRecord(v)) return null;
  const keys = Object.keys(v);
  if (keys.length === 0 || keys.length > 3) return null;
  if (!keys.every((k) => k === "data" || k === "errors" || k === "extensions")) return null;
  const hasData = "data" in v;
  const errors = v["errors"];
  if (!hasData && !Array.isArray(errors)) return null;
  if (
    Array.isArray(errors) &&
    !errors.every((e) => isRecord(e) && typeof e["message"] === "string")
  ) {
    return null;
  }
  const data = v["data"];
  if (hasData && data !== null && !isRecord(data)) return null;
  return {
    hasErrors: Array.isArray(errors) && errors.length > 0,
    strong: Array.isArray(errors) && (hasData || "extensions" in v),
  };
}

/** Accepts a single response or a batch (array) of them. */
export function graphqlResponseInfo(parsed: unknown, hinted: boolean): GraphqlResponseInfo | null {
  const items = Array.isArray(parsed) ? parsed.slice(0, MAX_BATCH_PROBE) : [parsed];
  if (items.length === 0) return null;
  const shapes: Shape[] = [];
  for (const item of items) {
    const s = shape(item);
    if (!s) return null;
    shapes.push(s);
  }
  if (!hinted && !shapes.some((s) => s.strong)) return null;
  return {
    hasErrors: shapes.some((s) => s.hasErrors),
    batched: Array.isArray(parsed),
    batchSize: Array.isArray(parsed) ? parsed.length : 1,
  };
}
