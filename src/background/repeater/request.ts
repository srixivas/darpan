import { getHeader, parseRawRequest, type Header } from "../../shared/http";
import { wireHeaders } from "../capture/convert";
import { base64ByteLength } from "../intercept/response";

export const MARKER_PARAM = "__darpan";

// Chrome rejects Host and Content-Length in Fetch.continueRequest (-32602 Unsafe header, P1 Probe 3).
const UNSAFE_HEADERS = new Set(["host", "content-length"]);

export type PreparedRequest =
  | {
      ok: true;
      method: string;
      url: string;
      safeHeaders: Header[];
      postData: string;
      warnings: string[];
    }
  | { ok: false; error: string };

export function schemeFromUrl(url: string | null | undefined): "http" | "https" {
  if (!url) return "https";
  try {
    return new URL(url).protocol === "http:" ? "http" : "https";
  } catch {
    return "https";
  }
}

export function appendMarker(url: string, token: string): { cleanUrl: string; markedUrl: string } {
  const parsed = new URL(url);
  // Fragments never reach the network and break query parsing if placed before the marker.
  const hashAt = parsed.href.indexOf("#");
  const cleanUrl = hashAt >= 0 ? parsed.href.slice(0, hashAt) : parsed.href;
  const sep = cleanUrl.includes("?")
    ? cleanUrl.endsWith("?") || cleanUrl.endsWith("&")
      ? ""
      : "&"
    : "?";
  return { cleanUrl, markedUrl: `${cleanUrl}${sep}${MARKER_PARAM}=${encodeURIComponent(token)}` };
}

/** Removes Repeater's own marker (identified by the secret) from a URL, leaving everything else. */
export function stripMarker(url: string, secret: string | null): string {
  // Before the secret is loaded, anything shaped like a marker is hidden rather than recorded.
  const re = new RegExp(`([?&])${MARKER_PARAM}=${secret ?? "[0-9a-f]{32}"}\\.[^&#]*(&?)`, "g");
  return url.replace(re, (_m, sep: string, amp: string) =>
    sep === "?" ? (amp ? "?" : "") : amp ? "&" : "",
  );
}

export function extractMarker(
  url: string,
  activeTokens: { readonly size: number; has(value: string): boolean },
): string | null {
  if (activeTokens.size === 0) return null;
  try {
    const parsed = new URL(url);
    for (const value of parsed.searchParams.getAll(MARKER_PARAM)) {
      if (activeTokens.has(value)) return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildRepeaterRequest(raw: string, scheme: "http" | "https"): PreparedRequest {
  const parsed = parseRawRequest(raw, { scheme });
  if (!parsed.ok) return parsed;
  const { method, url: rawUrl, headers, body } = parsed.value;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, error: `invalid request URL "${rawUrl}"` };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: `unsupported protocol "${url.protocol}"` };
  }

  const warnings: string[] = [];
  const host = getHeader(headers, "Host");
  if (host !== undefined && host.trim().toLowerCase() !== url.host.toLowerCase()) {
    warnings.push("Host header ignored: Chrome derives it from the URL");
  }

  // Probe 7: empty postData must be "" explicitly so Chrome never retains a placeholder body.
  const postData = body?.base64 ?? "";
  const bodyBytes = base64ByteLength(postData);
  const contentLength = getHeader(headers, "Content-Length");
  if (contentLength !== undefined && contentLength.trim() !== String(bodyBytes)) {
    warnings.push(`Content-Length removed: Chrome sets it from the body (${bodyBytes} bytes)`);
  }

  const safeHeaders = headers.filter((h) => !UNSAFE_HEADERS.has(h.name.toLowerCase()));
  return { ok: true, method, url: url.href, safeHeaders, postData, warnings };
}

function groupByLower(headers: readonly Header[]): Map<string, { name: string; values: string[] }> {
  const map = new Map<string, { name: string; values: string[] }>();
  for (const h of headers) {
    if (h.name.startsWith(":")) continue;
    const lower = h.name.toLowerCase();
    if (UNSAFE_HEADERS.has(lower)) continue;
    const existing = map.get(lower);
    const trimmed = h.value.trim();
    if (existing) existing.values.push(trimmed);
    else map.set(lower, { name: h.name, values: [trimmed] });
  }
  return map;
}

/** Compares user-supplied request headers against what Chrome actually sent on the wire. */
export function diffWireHeaders(
  sentHeaders: readonly Header[],
  wireHeadersObj: Record<string, string> | undefined,
): string[] {
  if (!wireHeadersObj) return [];
  const sentMap = groupByLower(sentHeaders);
  const wireMap = groupByLower(wireHeaders(wireHeadersObj));
  const warnings: string[] = [];

  for (const [lower, sent] of sentMap) {
    const wire = wireMap.get(lower);
    if (!wire) {
      warnings.push(`Header "${sent.name}" was not sent on the wire`);
      continue;
    }
    const sentJoined = sent.values.join(", ");
    const wireJoined = wire.values.join(", ");
    if (sentJoined !== wireJoined) {
      warnings.push(
        `Header "${sent.name}" was overridden on the wire (sent "${sentJoined}", wire "${wireJoined}")`,
      );
    }
  }

  const added: string[] = [];
  for (const [lower, wire] of wireMap) {
    if (!sentMap.has(lower)) added.push(wire.name);
  }
  if (added.length > 0) {
    warnings.push(`Chrome added headers on the wire: ${added.join(", ")}`);
  }
  return warnings;
}
