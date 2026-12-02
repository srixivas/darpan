// eslint-disable-next-line no-control-regex
const URL_CTL = /[\x00-\x1f\x7f]/;

export function joinBytes(chunks: Uint8Array[], sep: number): Uint8Array {
  if (chunks.length === 1) return chunks[0] ?? new Uint8Array(0);
  const total = chunks.reduce((sum, c) => sum + c.length, 0) + Math.max(0, chunks.length - 1);
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    if (i > 0) out[offset++] = sep;
    const chunk = chunks[i] ?? new Uint8Array(0);
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

// curl leaves only unreserved characters (A-Za-z0-9-_.~) unescaped.
const encodeComponent = (s: string): string =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export function urlEncodeData(val: string): string {
  const eq = val.indexOf("=");
  if (eq === 0) return encodeComponent(val.slice(1));
  if (eq > 0) return `${val.slice(0, eq)}=${encodeComponent(val.slice(eq + 1))}`;
  return encodeComponent(val);
}

export function validateUrl(url: string): string | null {
  if (!url || URL_CTL.test(url)) return "invalid URL";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "invalid URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "unsupported URL protocol";
  }
  return null;
}

export function appendQuery(url: string, suffix: string): string {
  const hashAt = url.indexOf("#");
  let head = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : url.slice(hashAt);
  if (/^https?:\/\/[^/?#]+$/i.test(head)) head += "/";
  return `${head}${head.includes("?") ? (/[?&]$/.test(head) ? "" : "&") : "?"}${suffix}${hash}`;
}
