import { errorEvent, isObj, jsonData } from "./sse";
import type { AiProvider, ProviderEvent } from "./types";

function parse(obj: Record<string, unknown>): ProviderEvent[] | null {
  switch (obj["type"]) {
    case "content_block_delta": {
      const delta = obj["delta"];
      if (!isObj(delta)) return null;
      if (delta["type"] !== "text_delta") return [];
      return typeof delta["text"] === "string" ? [{ type: "text", text: delta["text"] }] : null;
    }
    case "message_stop":
      return [{ type: "done" }];
    case "message_start":
    case "message_delta":
    case "content_block_start":
    case "content_block_stop":
    case "ping":
      return [];
    default:
      return null;
  }
}

const authHeaders = (token: string) => ({
  "x-api-key": token,
  "anthropic-version": "2023-06-01",
  // Required by the API for calls whose Origin is a browser context such as an extension page.
  "anthropic-dangerous-direct-browser-access": "true",
});

export const anthropic: AiProvider = {
  id: "anthropic",
  label: "Anthropic",
  group: "cloud",
  base: "https://api.anthropic.com",
  origins: ["https://api.anthropic.com/*"],
  originsFor: () => ["https://api.anthropic.com/*"],
  tokenOptional: false,
  defaultModel: "claude-sonnet-4-5",
  thirdParty: false,
  authHeaders,
  buildRequest: (input) => ({
    url: `${input.base}/v1/messages`,
    headers: { "content-type": "application/json", ...authHeaders(input.token) },
    body: JSON.stringify({
      model: input.model,
      max_tokens: input.maxOutputTokens,
      stream: true,
      messages: [{ role: "user", content: input.prompt }],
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
