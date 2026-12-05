import type { HttpRequest, HttpResponse } from "../http/types";

/** One captured request with its response, as the prompt builder and the export bundle read it. */
export type LlmExchange = {
  request: HttpRequest;
  response?: HttpResponse;
  durationMs?: number;
  /** Title of the tab it came from. Sensitive: shown only when secrets are included. */
  tabTitle?: string;
  /** Why there is no response, e.g. a failed request. */
  error?: string;
};
