import type { HistoryEntry } from "./types";

const bodyless = (e: HistoryEntry): boolean =>
  e.request.method === "HEAD" || e.response?.status === 204 || e.response?.status === 304;

/**
 * Marks the entry complete; says whether its body should be fetched or why it never will be.
 * The size that counts is the decoded one (`decodedBytes`, summed from Network.dataReceived):
 * getResponseBody returns the decoded body, so a small compressed transfer can be huge. Only
 * when it is unknown does the encoded size stand in.
 */
export function finishEntry(
  e: HistoryEntry,
  sizes: { encodedBytes: number; decodedBytes?: number },
  durationMs: number,
  maxBodyBytes: number,
): { entry: HistoryEntry; fetchBody: boolean } {
  const { encodedBytes } = sizes;
  const size = sizes.decodedBytes ?? encodedBytes;
  const fetchBody = !!e.response && !bodyless(e) && size <= maxBodyBytes;
  const response =
    e.response && !fetchBody
      ? {
          ...e.response,
          body: bodyless(e) ? { base64: "" } : { base64: "", unavailable: "too large" },
        }
      : e.response;
  const entry: HistoryEntry = {
    ...e,
    state: "complete",
    durationMs,
    encodedBytes,
    ...(response && { response }),
  };
  return { entry, fetchBody };
}
