import type { HistoryEntry } from "./types";

const bodyless = (e: HistoryEntry): boolean =>
  e.request.method === "HEAD" || e.response?.status === 204 || e.response?.status === 304;

/** Marks the entry complete; says whether its body should be fetched or why it never will be. */
export function finishEntry(
  e: HistoryEntry,
  encodedBytes: number,
  durationMs: number,
  maxBodyBytes: number,
): { entry: HistoryEntry; fetchBody: boolean } {
  const fetchBody = !!e.response && !bodyless(e) && encodedBytes <= maxBodyBytes;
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
