import type { KindHeaders } from "./types";

export function headerValue(headers: KindHeaders | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const want = name.toLowerCase();
  if (Array.isArray(headers)) {
    for (const h of headers as readonly { name: string; value: string }[]) {
      if (typeof h?.name === "string" && h.name.toLowerCase() === want) return String(h.value);
    }
    return undefined;
  }
  const rec = headers as Readonly<Record<string, string | readonly string[]>>;
  for (const key of Object.keys(rec)) {
    if (key.toLowerCase() !== want) continue;
    const v = rec[key];
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.join(", ");
  }
  return undefined;
}

/** Media type only, lowercased; null when absent or empty. */
export function parseMediaType(contentType: string | undefined): string | null {
  if (!contentType) return null;
  const semi = contentType.indexOf(";");
  const mime = (semi < 0 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return mime === "" ? null : mime;
}
