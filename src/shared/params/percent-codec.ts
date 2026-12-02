import { utf8Decode, utf8Encode } from "../http/bytes";
import type { ParamEncoding } from "./types";

function hexVal(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

function decodeHexByte(s: string, index: number): number {
  if (index + 2 >= s.length || s.charCodeAt(index) !== 0x25) return -1;
  const hi = hexVal(s.charCodeAt(index + 1));
  const lo = hexVal(s.charCodeAt(index + 2));
  return hi >= 0 && lo >= 0 ? (hi << 4) | lo : -1;
}

function decodeByteRun(bytes: Uint8Array, rawSlices: string[]): string {
  const whole = utf8Decode(bytes);
  if (whole !== null) return whole;

  const out: string[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    let matched = false;
    const maxLen = Math.min(4, bytes.length - offset);
    for (let len = maxLen; len >= 1; len--) {
      const piece = utf8Decode(bytes.subarray(offset, offset + len));
      if (piece !== null) {
        out.push(piece);
        offset += len;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out.push(rawSlices[offset] ?? "");
      offset += 1;
    }
  }
  return out.join("");
}

/**
 * Decodes percent-encoded strings (and `+` when `plusAsSpace` is true) in O(n) time,
 * leaving malformed `%` sequences and invalid UTF-8 bytes literal without throwing.
 */
export function safePercentDecode(raw: string, plusAsSpace = true): string {
  if (raw.indexOf("%") === -1 && (!plusAsSpace || raw.indexOf("+") === -1)) {
    return raw;
  }

  const out: string[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === undefined) break;
    if (plusAsSpace && ch === "+") {
      out.push(" ");
      i++;
      continue;
    }
    if (ch === "%") {
      const first = decodeHexByte(raw, i);
      if (first >= 0) {
        const bytes: number[] = [first];
        const slices: string[] = [raw.slice(i, i + 3)];
        i += 3;
        while (i < raw.length) {
          const next = decodeHexByte(raw, i);
          if (next < 0) break;
          bytes.push(next);
          slices.push(raw.slice(i, i + 3));
          i += 3;
        }
        out.push(decodeByteRun(Uint8Array.from(bytes), slices));
        continue;
      }
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

function encodeFallbackUtf8(text: string): string {
  const bytes = utf8Encode(text);
  const out: string[] = [];
  for (const b of bytes) {
    if (
      (b >= 0x41 && b <= 0x5a) ||
      (b >= 0x61 && b <= 0x7a) ||
      (b >= 0x30 && b <= 0x39) ||
      b === 0x2d ||
      b === 0x5f ||
      b === 0x2e ||
      b === 0x7e
    ) {
      out.push(String.fromCharCode(b));
    } else {
      out.push(`%${b.toString(16).toUpperCase().padStart(2, "0")}`);
    }
  }
  return out.join("");
}

export function encodeUrlParam(text: string, encoding: ParamEncoding): string {
  let encoded: string;
  try {
    encoded = encodeURIComponent(text);
  } catch {
    encoded = encodeFallbackUtf8(text);
  }
  if (encoding === "form") {
    return encoded
      .replace(/%20/g, "+")
      .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  }
  return encoded;
}
