/** `oversized` marks an event that went past the size cap: its data was dropped, not parsed. */
export type SseEvent = { event: string; data: string; oversized?: true };

/** Cap on one line and on one event's data, so a hostile stream cannot grow memory without end. */
export const MAX_EVENT_CHARS = 1_000_000;

/** Incremental Server-Sent Events parser (WHATWG event-stream format, minus id/retry). */
export function createSseParser(maxChars = MAX_EVENT_CHARS): {
  feed(chunk: string): SseEvent[];
  end(): SseEvent[];
} {
  let buffer = "";
  let event = "";
  let data: string[] = [];
  let size = 0;
  let oversized = false;
  /** Inside a line that went past the cap: discard until its end. */
  let skipping = false;

  const dispatch = (out: SseEvent[]) => {
    if (oversized) out.push({ event, data: "", oversized: true });
    else if (data.length > 0) out.push({ event, data: data.join("\n") });
    event = "";
    data = [];
    size = 0;
    oversized = false;
  };

  const line = (raw: string, out: SseEvent[]) => {
    if (raw === "") return dispatch(out);
    if (raw.startsWith(":")) return;
    const colon = raw.indexOf(":");
    const field = colon === -1 ? raw : raw.slice(0, colon);
    let value = colon === -1 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data" && !oversized) {
      size += value.length + 1;
      if (size > maxChars) {
        oversized = true;
        data = [];
      } else data.push(value);
    }
  };

  return {
    feed(chunk) {
      const out: SseEvent[] = [];
      let text = chunk;
      if (skipping) {
        const nl = /\r\n|\r|\n/.exec(text);
        if (!nl) return out;
        skipping = false;
        text = text.slice(nl.index + nl[0].length);
      }
      buffer += text;
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = lines.pop() ?? "";
      for (const l of lines) line(l, out);
      if (buffer.length > maxChars) {
        buffer = "";
        skipping = true;
        oversized = true;
      }
      return out;
    },
    end() {
      const out: SseEvent[] = [];
      if (buffer !== "") line(buffer, out);
      buffer = "";
      skipping = false;
      dispatch(out);
      return out;
    },
  };
}

export type Json = Record<string, unknown>;

export const isObj = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Parses event data as a JSON object; anything else is null and gets dropped by the caller. */
export function jsonData(event: SseEvent): Json | null {
  try {
    const parsed: unknown = JSON.parse(event.data);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The `{ "error": { "message": ... } }` shape every supported provider uses. */
export function errorEvent(obj: Json): { type: "error"; message: string } | null {
  const err = obj["error"];
  if (!isObj(err)) return null;
  const message = typeof err["message"] === "string" ? err["message"] : "Provider error";
  return { type: "error", message };
}
