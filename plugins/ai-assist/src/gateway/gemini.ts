import { errorEvent, isObj, jsonData } from "./sse";
import type { AiProvider, ProviderEvent } from "./types";

function parse(obj: Record<string, unknown>): ProviderEvent[] | null {
  const candidates = obj["candidates"];
  if (!Array.isArray(candidates)) return null;
  const out: ProviderEvent[] = [];
  for (const cand of candidates) {
    if (!isObj(cand)) return null;
    const content = cand["content"];
    if (content === undefined) continue;
    if (!isObj(content) || !Array.isArray(content["parts"])) return null;
    for (const part of content["parts"]) {
      if (!isObj(part)) return null;
      if (typeof part["text"] === "string" && part["text"] !== "") {
        out.push({ type: "text", text: part["text"] });
      }
    }
  }
  return out;
}

// A header, not the `key=` query parameter, so the token never appears in a URL.
const authHeaders = (token: string) => ({ "x-goog-api-key": token });

export const gemini: AiProvider = {
  id: "gemini",
  label: "Gemini",
  group: "cloud",
  base: "https://generativelanguage.googleapis.com",
  origins: ["https://generativelanguage.googleapis.com/*"],
  originsFor: () => ["https://generativelanguage.googleapis.com/*"],
  tokenOptional: false,
  defaultModel: "gemini-2.5-flash",
  thirdParty: false,
  authHeaders,
  buildRequest: (input) => ({
    url: `${input.base}/v1beta/models/${encodeURIComponent(input.model)}:streamGenerateContent?alt=sse`,
    headers: { "content-type": "application/json", ...authHeaders(input.token) },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: input.prompt }] }],
      generationConfig: { maxOutputTokens: input.maxOutputTokens },
    }),
  }),
  parseEvent: (event) => {
    const obj = jsonData(event);
    if (!obj) return [{ type: "dropped" }];
    const err = errorEvent(obj);
    if (err) return [err];
    return parse(obj) ?? [{ type: "dropped" }];
  },
};
