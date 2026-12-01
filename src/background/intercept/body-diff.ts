import { base64ToBytes, utf8Decode, type Body, type Header } from "../../shared/http";

// What serializeRequest/serializeResponse show instead of a body; never a body to send.
const PLACEHOLDER =
  /^\[(?:body unavailable: [^\]\r\n]*|binary body: \d+ bytes — view as hex)\](?:\r\n\[body truncated\])?$/;

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Values are compared trimmed: the raw parser trims them, so untouched padding is not an edit. */
export const sameHeaders = (a: Header[], b: Header[]): boolean =>
  a.length === b.length &&
  a.every((h, i) => h.name === b[i]?.name && h.value.trim() === b[i]?.value.trim());

/** The body part of a serialized message, as the editor showed it (placeholders included). */
export function shownBody(serialized: string): string {
  const at = serialized.indexOf("\r\n\r\n");
  return at < 0 ? "" : serialized.slice(at + 4);
}

/**
 * The new body bytes, or null when the edit left the body as shown, so a placeholder for a
 * binary or unavailable body never replaces the real bytes.
 */
export function changedBody(
  original: Body | undefined,
  shown: Uint8Array,
  next: Body | undefined,
): Uint8Array | null {
  const bytes = base64ToBytes(next?.base64 ?? "");
  const orig = original?.unavailable ? null : base64ToBytes(original?.base64 ?? "");
  if ((orig && sameBytes(bytes, orig)) || sameBytes(bytes, shown)) return null;
  // An edit made against an older view (e.g. while the body was loading) keeps the real body.
  if (PLACEHOLDER.test(utf8Decode(bytes) ?? "")) return null;
  return bytes;
}
