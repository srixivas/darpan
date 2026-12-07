import type { ProviderId } from "./providers";

export type SseEvent = { event: string; data: string };

/** Incremental Server-Sent Events parser (WHATWG event-stream format, minus id/retry). */
export function createSseParser(): { feed(chunk: string): SseEvent[]; end(): SseEvent[] } {
  let buffer = "";
  let event = "";
  let data: string[] = [];

  const dispatch = (out: SseEvent[]) => {
    if (data.length > 0) out.push({ event, data: data.join("\n") });
    event = "";
    data = [];
  };

  const line = (raw: string, out: SseEvent[]) => {
    if (raw === "") return dispatch(out);
    if (raw.startsWith(":")) return;
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  };

  return {
    feed(chunk) {
      buffer += chunk;
      const out: SseEvent[] = [];
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = lines.pop() ?? "";
      for (const l of lines) line(l, out);
      return out;
    },
    end() {
      const out: SseEvent[] = [];
      if (buffer !== "") line(buffer, out);
      buffer = "";
      dispatch(out);
      return out;
    },
  };
}

/** Model text is only ever a plain string; the panel renders it as a text node. */
export type StreamOutput =
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; message: string }
  | { type: "dropped" };

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function errorOf(obj: Json): StreamOutput | null {
  const err = obj["error"];
  if (!isObj(err)) return null;
  const message = typeof err["message"] === "string" ? err["message"] : "Provider error";
  return { type: "error", message };
}

function openAiDelta(obj: Json): StreamOutput[] | null {
  const choices = obj["choices"];
  if (!Array.isArray(choices)) return null;
  const out: StreamOutput[] = [];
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

function anthropicDelta(obj: Json): StreamOutput[] | null {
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

function geminiDelta(obj: Json): StreamOutput[] | null {
  const candidates = obj["candidates"];
  if (!Array.isArray(candidates)) return null;
  const out: StreamOutput[] = [];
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

function decodeEvent(id: ProviderId, ev: SseEvent): StreamOutput[] {
  if ((id === "openai" || id === "openrouter") && ev.data === "[DONE]") return [{ type: "done" }];
  let parsed: unknown;
  try {
    parsed = JSON.parse(ev.data);
  } catch {
    return [{ type: "dropped" }];
  }
  if (!isObj(parsed)) return [{ type: "dropped" }];
  const err = errorOf(parsed);
  if (err) return [err];
  const out =
    id === "anthropic"
      ? anthropicDelta(parsed)
      : id === "gemini"
        ? geminiDelta(parsed)
        : openAiDelta(parsed);
  return out ?? [{ type: "dropped" }];
}

/**
 * Turns a provider's streamed response body into text deltas. Every event is parsed as JSON data;
 * anything else (an HTML error page, a malformed event) is dropped, never passed through.
 */
export function createStreamDecoder(id: ProviderId): {
  feed(chunk: string): StreamOutput[];
  end(): StreamOutput[];
} {
  const sse = createSseParser();
  return {
    feed: (chunk) => sse.feed(chunk).flatMap((ev) => decodeEvent(id, ev)),
    end: () => sse.end().flatMap((ev) => decodeEvent(id, ev)),
  };
}
