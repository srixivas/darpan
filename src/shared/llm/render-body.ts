import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { Body } from "../http/types";

export const BODY_CHAR_CAP = 8000;

/**
 * Body text for a prompt, or a label saying why there is none. Bytes that are not text are never
 * emitted. Run this on an already redacted body; redaction replaces unverifiable bodies with a label.
 */
export function renderBody(body: Body | undefined, cap = BODY_CHAR_CAP): string | null {
  if (!body) return null;
  if (body.unavailable !== undefined) return `[body unavailable: ${body.unavailable}]`;
  if (body.base64 === "") return null;
  if (body.truncated) return "[body omitted: capture was truncated, so it cannot be checked]";
  const bytes = base64ToBytes(body.base64);
  const text = bytes.includes(0) ? null : utf8Decode(bytes);
  if (text === null) return `[body omitted: binary, ${bytes.length} bytes]`;
  if (text.length <= cap) return text;
  return `${text.slice(0, cap)}\n[... body truncated: ${text.length - cap} more characters]`;
}
