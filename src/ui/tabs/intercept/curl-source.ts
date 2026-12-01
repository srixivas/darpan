import { PLACEHOLDER, base64ToBytes, parseRawRequest, utf8Decode } from "../../../shared/http";
import type { RequestSource } from "../../components/CopyCurlButton";

/** The request to copy as curl from the editor text; a placeholder body is never sent as data. */
export function curlRequestFromRaw(raw: string, scheme: "http" | "https"): RequestSource {
  const parsed = parseRawRequest(raw, { scheme });
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { body, ...request } = parsed.value;
  const shown = body ? (utf8Decode(base64ToBytes(body.base64)) ?? "") : "";
  if (body && PLACEHOLDER.test(shown)) {
    return { ok: true, request, note: "body not included (binary/too large)" };
  }
  return { ok: true, request: parsed.value };
}
