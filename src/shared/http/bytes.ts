const CHUNK = 0x8000;
const LINE = 16;

export function bytesToBase64(bytes: Uint8Array): string {
  // Chunked: spreading a large array into fromCharCode overflows the call stack.
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function utf8Decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Text = valid UTF-8, no NUL, and under 5% C0 control chars other than tab/LF/CR. */
export function isLikelyText(bytes: Uint8Array): boolean {
  if (utf8Decode(bytes) === null) return false;
  let controls = 0;
  for (const b of bytes) {
    if (b === 0) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) controls++;
  }
  return controls === 0 || controls < bytes.length * 0.05;
}

export function toHex(bytes: Uint8Array, offset = 0, length = bytes.length - offset): string {
  const end = Math.min(bytes.length, offset + length);
  const lines: string[] = [];
  for (let pos = offset; pos < end; pos += LINE) {
    const row = bytes.subarray(pos, Math.min(pos + LINE, end));
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(row, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : "."));
    const addr = pos.toString(16).padStart(8, "0");
    lines.push(`${addr}  ${hex.padEnd(LINE * 3 - 1)}  |${ascii.join("")}|`);
  }
  return lines.join("\n");
}
