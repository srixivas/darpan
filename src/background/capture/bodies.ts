import type { Body } from "../../shared/http";
import type { Cdp, CdpTarget } from "../session/cdp";
import { bodyFromCdp } from "./convert";

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Request body Chrome did not inline; undefined means it could not be fetched.
 * The CDP string is decoded text, so non-ASCII content may not match the wire bytes:
 * `lossy` tells the caller to flag the body as incomplete.
 */
export async function fetchRequestBody(
  cdp: Cdp,
  target: CdpTarget,
  requestId: string,
): Promise<{ body: Body; lossy: boolean } | undefined> {
  try {
    const { postData } = await cdp.send(target, "Network.getRequestPostData", { requestId });
    return {
      body: bodyFromCdp(postData, false),
      lossy: [...postData].some((c) => c.charCodeAt(0) > 0x7f),
    };
  } catch {
    return undefined;
  }
}

/** A body over the per-entry cap keeps its first bytes and says so (whole base64 groups only). */
function capBody(body: Body, maxBytes: number): Body {
  const maxChars = Math.floor(maxBytes / 3) * 4;
  if (body.base64.length <= maxChars) return body;
  return { base64: body.base64.slice(0, maxChars), truncated: true };
}

/** Never throws: failures become `unavailable` so the UI can show why. */
export async function fetchResponseBody(
  cdp: Cdp,
  target: CdpTarget,
  requestId: string,
  maxBytes: number,
): Promise<Body> {
  try {
    const { body, base64Encoded } = await cdp.send(target, "Network.getResponseBody", {
      requestId,
    });
    return capBody(bodyFromCdp(body, base64Encoded), maxBytes);
  } catch (err) {
    return { base64: "", unavailable: reason(err) };
  }
}
