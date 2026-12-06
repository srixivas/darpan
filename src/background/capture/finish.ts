import type { HistoryEntry } from "./types";
import { getHeaders } from "../../shared/http";
import { SIZE_UNKNOWN_REASON, tooLargeReason } from "../../shared/lazy-body";

const bodyless = (e: HistoryEntry): boolean =>
  e.request.method === "HEAD" || e.response?.status === 204 || e.response?.status === 304;

const hasUnknownCompressedSize = (e: HistoryEntry, decodedBytes: number | undefined): boolean => {
  if (decodedBytes !== undefined) return false;
  return getHeaders(e.response?.headers ?? [], "Content-Encoding")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().toLowerCase())
    .some((value) => value !== "" && value !== "identity");
};

const LAZY_TYPES = new Set(["Image", "Media", "Font"]);

// Over-cap and unknown-size bodies are never fetched on their own, but each says why and can be
// loaded on request (see onDemandBody): no reason here is a dead end.
const unavailableReason = (unknownCompressed: boolean, tooLarge: boolean, size: number): string =>
  unknownCompressed ? SIZE_UNKNOWN_REASON : tooLarge ? tooLargeReason(size) : "not loaded";

/**
 * Marks the entry complete; says whether its body should be fetched or why it never will be.
 * The size that counts is the decoded one (`decodedBytes`, summed from Network.dataReceived):
 * getResponseBody returns the decoded body, so a small compressed transfer can be huge. The
 * encoded size stands in only for uncompressed responses; an unknown compressed size is unsafe.
 */
export function finishEntry(
  e: HistoryEntry,
  sizes: { encodedBytes: number; decodedBytes?: number },
  durationMs: number,
  limits: { maxBodyBytes: number; autoFetchBytes: number },
): { entry: HistoryEntry; fetchBody: boolean } {
  const { encodedBytes } = sizes;
  const unknownCompressed = hasUnknownCompressedSize(e, sizes.decodedBytes);
  const size = sizes.decodedBytes ?? encodedBytes;
  const tooLarge = size > limits.maxBodyBytes;
  // Media never reads well as a body, and big ones cost memory: fetched later, on demand.
  const deferred = LAZY_TYPES.has(e.resourceType) || size > limits.autoFetchBytes;
  const fetchBody = !!e.response && !bodyless(e) && !unknownCompressed && !tooLarge && !deferred;
  const response =
    e.response && !fetchBody
      ? {
          ...e.response,
          body: bodyless(e)
            ? { base64: "" }
            : {
                base64: "",
                unavailable: unavailableReason(unknownCompressed, tooLarge, size),
              },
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
