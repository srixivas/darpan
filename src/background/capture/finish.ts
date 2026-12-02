import type { HistoryEntry } from "./types";
import { getHeaders } from "../../shared/http";

const bodyless = (e: HistoryEntry): boolean =>
  e.request.method === "HEAD" || e.response?.status === 204 || e.response?.status === 304;

const hasUnknownCompressedSize = (e: HistoryEntry, decodedBytes: number | undefined): boolean => {
  if (decodedBytes !== undefined) return false;
  return getHeaders(e.response?.headers ?? [], "Content-Encoding")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().toLowerCase())
    .some((value) => value !== "" && value !== "identity");
};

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
  maxBodyBytes: number,
): { entry: HistoryEntry; fetchBody: boolean } {
  const { encodedBytes } = sizes;
  const unknownCompressed = hasUnknownCompressedSize(e, sizes.decodedBytes);
  const size = sizes.decodedBytes ?? encodedBytes;
  const fetchBody = !!e.response && !bodyless(e) && !unknownCompressed && size <= maxBodyBytes;
  const response =
    e.response && !fetchBody
      ? {
          ...e.response,
          body: bodyless(e)
            ? { base64: "" }
            : {
                base64: "",
                unavailable: unknownCompressed ? "compressed body size unknown" : "too large",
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
