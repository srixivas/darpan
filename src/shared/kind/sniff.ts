import type { KindKey } from "./types";

function startsWith(b: Uint8Array, at: number, sig: readonly number[]): boolean {
  if (b.length < at + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (b[at + i] !== sig[i]) return false;
  return true;
}

function ascii(b: Uint8Array, at: number, s: string): boolean {
  if (b.length < at + s.length) return false;
  for (let i = 0; i < s.length; i++) {
    let c = b[at + i] ?? 0;
    if (c >= 65 && c <= 90) c += 32;
    if (c !== s.charCodeAt(i)) return false;
  }
  return true;
}

const isWs = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13;

/**
 * Only high-confidence signatures; anything ambiguous returns null because a
 * false positive is worse than a miss.
 */
export function sniffKind(head: Uint8Array): KindKey | null {
  if (head.length === 0) return null;
  if (startsWith(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image";
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return "image";
  if (ascii(head, 0, "gif87a") || ascii(head, 0, "gif89a")) return "image";
  if (ascii(head, 0, "riff") && ascii(head, 8, "webp")) return "image";
  if (ascii(head, 0, "%pdf-")) return "pdf";
  if (startsWith(head, 0, [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])) return "wasm";

  let i = startsWith(head, 0, [0xef, 0xbb, 0xbf]) ? 3 : 0;
  while (i < head.length && isWs(head[i] ?? 0)) i++;
  if (i >= head.length) return null;
  const c = head[i] ?? 0;
  if (c === 0x3c) {
    if (ascii(head, i, "<!doctype html") || ascii(head, i, "<html")) return "html";
    if (ascii(head, i, "<?xml")) return "xml";
    return null;
  }
  const next = head[i + 1] ?? 0;
  if (c === 0x7b && (next === 0x22 || next === 0x7d)) return "json";
  if (c === 0x5b && (next === 0x7b || next === 0x22 || next === 0x5d)) return "json";
  if (head.indexOf(0) >= 0) return "binary";
  return null;
}
