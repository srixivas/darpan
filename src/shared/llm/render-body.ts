import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { Body } from "../http/types";

export const BODY_CHAR_CAP = 8000;

export type RenderBodyOptions = {
  /** Applied to the whole text before it is cut, so no fragment of a secret straddles the cap. */
  scrub?: (text: string) => string;
  cap?: number;
};

/** Cuts at `cap` without leaving half of a `<...>` placeholder behind. */
function cutAt(text: string, cap: number): string {
  return text.slice(0, cap).replace(/<[\w-]*$/, "");
}

/**
 * Body text for a prompt, or a label saying why there is none. Bytes that are not text are never
 * emitted. Run this on an already redacted body; redaction replaces unverifiable bodies with a label.
 */
export function renderBody(body: Body | undefined, opts: RenderBodyOptions = {}): string | null {
  if (!body) return null;
  if (body.unavailable !== undefined) return `[body unavailable: ${body.unavailable}]`;
  if (body.truncated) return "[body omitted: capture was truncated, so it cannot be checked]";
  if (body.base64 === "") return null;
  const bytes = base64ToBytes(body.base64);
  const decoded = bytes.includes(0) ? null : utf8Decode(bytes);
  if (decoded === null) return `[body omitted: binary, ${bytes.length} bytes]`;
  const text = opts.scrub ? opts.scrub(decoded) : decoded;
  const cap = opts.cap ?? BODY_CHAR_CAP;
  if (text.length <= cap) return text;
  const kept = cutAt(text, cap);
  return `${kept}\n[... body truncated: ${text.length - kept.length} more characters]`;
}
