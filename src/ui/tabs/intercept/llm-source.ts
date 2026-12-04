import type { HttpResponse } from "../../../shared/http";
import type { LlmSource } from "../../components/llm-source";
import { curlRequestFromRaw } from "./curl-source";

/** The edited raw request, plus the latest response when there is one, as a single exchange. */
export function llmSourceFromRaw(
  raw: string,
  scheme: "http" | "https",
  response?: { value: HttpResponse; durationMs?: number },
): LlmSource {
  const req = curlRequestFromRaw(raw, scheme);
  if (!req.ok) return req;
  return {
    ok: true,
    exchanges: [
      {
        request: req.request,
        ...(response ? { response: response.value } : {}),
        ...(response?.durationMs === undefined ? {} : { durationMs: response.durationMs }),
      },
    ],
    ...(req.note ? { note: req.note } : {}),
  };
}
