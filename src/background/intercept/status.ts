// Codes Chromium has a reason phrase for (net/http/http_status_code_list.h). For any other code an
// omitted responsePhrase is rejected with -32602 and the request stays paused (P3b Q5).
const KNOWN: ReadonlySet<number> = new Set([
  100, 101, 103, 200, 201, 202, 203, 204, 205, 206, 300, 301, 302, 303, 304, 305, 307, 308, 400,
  401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414, 415, 416, 417, 418, 425,
  429, 500, 501, 502, 503, 504, 505,
]);

/** The responsePhrase to send: the user's, none for a code Chrome knows, else "Unknown". */
export function phraseFor(status: number, reason: string): { responsePhrase?: string } {
  if (reason !== "") return { responsePhrase: reason };
  return KNOWN.has(status) ? {} : { responsePhrase: "Unknown" };
}

export const is3xx = (status: number): boolean => status >= 300 && status < 400;
