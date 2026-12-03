import { MAX_INSPECT_BYTES, SNIFF_BYTES, type KindBody } from "./types";

export interface InspectedBody {
  /** First MAX_INSPECT_BYTES decoded as text. */
  text: string;
  /** First SNIFF_BYTES as bytes. */
  head: Uint8Array;
  /** Body exceeded the inspection cap; parsing is skipped. */
  truncated: boolean;
  empty: boolean;
}

const EMPTY: InspectedBody = { text: "", head: new Uint8Array(0), truncated: false, empty: true };

export function inspectBody(body: KindBody | undefined): InspectedBody {
  if (body === undefined || body === null || body.length === 0) return EMPTY;
  if (typeof body === "string") {
    let text = body.length > MAX_INSPECT_BYTES ? body.slice(0, MAX_INSPECT_BYTES) : body;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const head = new TextEncoder().encode(text.slice(0, SNIFF_BYTES)).subarray(0, SNIFF_BYTES);
    return { text, head, truncated: body.length > MAX_INSPECT_BYTES, empty: false };
  }
  if (!(body instanceof Uint8Array)) return EMPTY;
  const bytes = body.subarray(0, MAX_INSPECT_BYTES);
  return {
    text: new TextDecoder("utf-8").decode(bytes),
    head: body.subarray(0, SNIFF_BYTES),
    truncated: body.length > MAX_INSPECT_BYTES,
    empty: false,
  };
}

/** JSON.parse only within the cap; undefined when unparsable or truncated. */
export function parseJsonBody(body: InspectedBody): unknown {
  if (body.truncated || body.empty) return undefined;
  try {
    return JSON.parse(body.text);
  } catch {
    return undefined;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
