import type { Cdp, CdpTarget } from "../session/cdp";
import { base64ToBytes, utf8Encode } from "../../shared/http";
import { errorMessage } from "../session/state";

const CHUNK_BYTES = 512 * 1024;
/** The whole read, however many chunks it takes; each IO.read has its own timeout on top. */
const DEADLINE_MS = 30_000;

export type StreamRead =
  /** The whole decoded body. */
  | { kind: "bytes"; bytes: Uint8Array }
  /** More than `hardMax` bytes: reading stopped, nothing is kept. */
  | { kind: "overflow" }
  /** Chrome refused the stream: nothing was taken, the pause can still be continued. */
  | { kind: "refused"; error: string }
  /** The read failed after the stream was taken: only fulfill or fail can release the pause now. */
  | { kind: "broken"; error: string };

/**
 * Reads a paused response's decoded body through Fetch.takeResponseBodyAsStream and IO.read, at
 * most `hardMax` bytes of it. Unlike getResponseBody this is bounded: a compressed body whose
 * decoded size is unknown is never materialized past the limit. The stream carries the decoded
 * bytes. Taking it is one-way (checked in Chromium 159): continueResponse is then rejected with
 * "Unable to continue request as is after body is taken", even after the stream was closed, and
 * the request stays paused. The caller must end the pause with fulfillRequest or failRequest.
 */
export async function readBodyStream(
  cdp: Pick<Cdp, "send">,
  target: CdpTarget,
  requestId: string,
  hardMax: number,
): Promise<StreamRead> {
  let handle: string;
  try {
    ({ stream: handle } = await cdp.send(target, "Fetch.takeResponseBodyAsStream", { requestId }));
  } catch (err) {
    return { kind: "refused", error: errorMessage(err) };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + DEADLINE_MS;
  try {
    for (;;) {
      if (Date.now() > deadline) return { kind: "broken", error: "body read timed out" };
      const r = await cdp.send(target, "IO.read", { handle, size: CHUNK_BYTES });
      const chunk = r.base64Encoded ? base64ToBytes(r.data) : utf8Encode(r.data);
      total += chunk.length;
      if (total > hardMax) return { kind: "overflow" };
      chunks.push(chunk);
      if (r.eof === true) break;
    }
  } catch (err) {
    return { kind: "broken", error: errorMessage(err) };
  } finally {
    // The handle holds the body in Chrome until closed; a failed close changes nothing for us.
    cdp.send(target, "IO.close", { handle }).catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.length;
  }
  return { kind: "bytes", bytes };
}
