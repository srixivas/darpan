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

/** Never throws: failures become `unavailable` so the UI can show why. */
export async function fetchResponseBody(
  cdp: Cdp,
  target: CdpTarget,
  requestId: string,
): Promise<Body> {
  try {
    const { body, base64Encoded } = await cdp.send(target, "Network.getResponseBody", {
      requestId,
    });
    return bodyFromCdp(body, base64Encoded);
  } catch (err) {
    return { base64: "", unavailable: reason(err) };
  }
}
