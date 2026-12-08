import { createSseParser } from "./sse";
import type { AiProvider, ProviderEvent, ProviderRequestInput } from "./types";

export const INPUT: ProviderRequestInput = {
  prompt: "hello <b>world</b>",
  model: "m-1",
  maxOutputTokens: 100,
  token: "tok-123",
  base: "https://base.example",
};

/** Feeds raw stream text through the SSE parser and the provider's event decoder. */
export function decode(provider: AiProvider, chunks: string[]): ProviderEvent[] {
  const sse = createSseParser();
  const events = [...chunks.flatMap((c) => sse.feed(c)), ...sse.end()];
  return events.flatMap((e) => provider.parseEvent(e));
}

export const texts = (out: ProviderEvent[]) =>
  out.flatMap((o) => (o.type === "text" ? [o.text] : [])).join("");

export const count = (out: ProviderEvent[], type: ProviderEvent["type"]) =>
  out.filter((o) => o.type === type).length;
