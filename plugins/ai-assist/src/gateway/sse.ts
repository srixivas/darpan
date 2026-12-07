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
