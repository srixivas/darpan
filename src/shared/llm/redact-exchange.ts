import type { CredentialRules } from "../credentials";
import type { Header } from "../http/types";
import { redactRequest, redactResponse, redactText, type Mask } from "../redact";
import type { LlmExchange } from "./types";

export type RedactedExchange = {
  exchange: LlmExchange;
  /** Headers dropped because they were malformed (never passed through unchecked). */
  droppedHeaders: { request: number; response: number };
};

const VALID_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Control characters, including bare CR/LF, cannot appear in a real header value (tab can).
// eslint-disable-next-line no-control-regex
const BAD_VALUE = /[\u0000-\u0008\u000a-\u001f\u007f]/;

function wellFormed(headers: readonly Header[]): Header[] {
  return headers.filter((h) => VALID_NAME.test(h.name) && !BAD_VALUE.test(h.value));
}

/**
 * Redacts one exchange with the shared fail-closed rules, response included. The input is only
 * read. The export bundle uses this too, so both mask the same way.
 */
export function redactExchange(
  ex: LlmExchange,
  /** Null leaves values as captured (the per-copy "include secrets" opt-in). */
  mask: Mask | null,
  rules?: CredentialRules,
): RedactedExchange {
  const reqHeaders = wellFormed(ex.request.headers);
  const request = { ...ex.request, headers: reqHeaders };
  const out: LlmExchange = {
    ...ex,
    request: mask ? redactRequest(request, rules, mask).request : request,
  };
  // A tab title can carry names or ids, so a redacted copy never has it.
  if (mask) delete out.tabTitle;
  // Free-form strings (a failure message can carry a URL with a token) get the same value pass.
  if (mask && ex.error !== undefined) out.error = redactText(ex.error, rules, mask);
  const dropped = { request: ex.request.headers.length - reqHeaders.length, response: 0 };
  if (ex.response) {
    const resHeaders = wellFormed(ex.response.headers);
    dropped.response = ex.response.headers.length - resHeaders.length;
    const response = { ...ex.response, headers: resHeaders };
    out.response = mask ? redactResponse(response, rules, mask).response : response;
    if (mask) out.response.statusText = redactText(response.statusText, rules, mask);
  }
  return { exchange: out, droppedHeaders: dropped };
}
