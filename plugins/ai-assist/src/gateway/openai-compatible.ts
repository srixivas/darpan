import { errorEvent, isObj, jsonData } from "./sse";
import type { AiProvider, ProviderEvent, ProviderGroup, UserBase } from "./types";

export type OpenAiCompatibleOptions = {
  id: string;
  label: string;
  group: ProviderGroup;
  base: string;
  origins: readonly string[];
  userBase?: UserBase;
  originsFor?: (base: string) => readonly string[];
  tokenOptional?: boolean;
  /** Path of the chat completions endpoint under `base`. */
  path: string;
  defaultModel: string;
  thirdParty: boolean;
  /** OpenAI renamed the output cap; compatible servers mostly still read `max_tokens`. */
  outputCapField: "max_tokens" | "max_completion_tokens";
};

function parseChunk(obj: Record<string, unknown>): ProviderEvent[] | null {
  const choices = obj["choices"];
  if (!Array.isArray(choices)) return null;
  const out: ProviderEvent[] = [];
  for (const c of choices) {
    if (!isObj(c)) return null;
    const delta = c["delta"];
    if (delta === undefined) continue;
    if (!isObj(delta)) return null;
    const content = delta["content"];
    if (content === undefined || content === null) continue;
    if (typeof content !== "string") return null;
    if (content !== "") out.push({ type: "text", text: content });
  }
  return out;
}

/**
 * Builds an adapter for any OpenAI-compatible chat completions API (OpenAI, OpenRouter, and later
 * a local server). Only the endpoint, labels and output-cap field differ between them.
 */
export function openAiCompatibleProvider(opts: OpenAiCompatibleOptions): AiProvider {
  const authHeaders = (token: string): Record<string, string> =>
    token === "" ? {} : { authorization: `Bearer ${token}` };
  return {
    id: opts.id,
    label: opts.label,
    group: opts.group,
    base: opts.base,
    ...(opts.userBase ? { userBase: opts.userBase } : {}),
    origins: opts.origins,
    originsFor: opts.originsFor ?? (() => opts.origins),
    tokenOptional: opts.tokenOptional ?? false,
    defaultModel: opts.defaultModel,
    thirdParty: opts.thirdParty,
    authHeaders,
    buildRequest: (input) => ({
      url: `${input.base}${opts.path}`,
      headers: { "content-type": "application/json", ...authHeaders(input.token) },
      body: JSON.stringify({
        model: input.model,
        [opts.outputCapField]: input.maxOutputTokens,
        stream: true,
        messages: [{ role: "user", content: input.prompt }],
      }),
    }),
    parseEvent: (event) => {
      if (event.data === "[DONE]") return [{ type: "done" }];
      const obj = jsonData(event);
      if (!obj) return [{ type: "dropped" }];
      const err = errorEvent(obj);
      if (err) return [err];
      return parseChunk(obj) ?? [{ type: "dropped" }];
    },
  };
}
