import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { Header, HttpRequest } from "../http/types";

// RFC 9110 token. Anything else in a method or header name is not safe to show as a plain word.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// C0 controls except tab/LF, plus DEL (ESC is C0). A terminal can act on these when pasted.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f]/;

/** ANSI-C quoting for text: controls become \xHH so nothing raw reaches the terminal. */
function ansiText(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "'") out += "\\x27";
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (c < 0x20 || c === 0x7f) out += `\\x${c.toString(16).padStart(2, "0")}`;
    else out += ch;
  }
  return `$'${out}'`;
}

function shellQuote(s: string): string {
  return UNSAFE.test(s) ? ansiText(s) : `'${s.replaceAll("'", "'\\''")}'`;
}

/** Every non-printable byte as \xHH; shared by `$'…'` and `printf %b` forms. */
function hexEscape(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    const printable = b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c;
    out += printable ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`;
  }
  return out;
}

type Body = { kind: "text"; value: string } | { kind: "binary"; bytes: Uint8Array };

function bodyOf(req: HttpRequest): Body | null {
  const body = req.body;
  if (!body || body.unavailable !== undefined) return null;
  const bytes = base64ToBytes(body.base64);
  if (bytes.length === 0) return null;
  const text = utf8Decode(bytes);
  // NUL cannot live inside $'…' (shells truncate there), so such text is treated as binary.
  return text !== null && !bytes.includes(0)
    ? { kind: "text", value: text }
    : { kind: "binary", bytes };
}

export function toCurl(req: HttpRequest, opts: { includeCookies?: boolean } = {}): string {
  const includeCookies = opts.includeCookies ?? true;
  const notes: string[] = [];
  if (!TOKEN.test(req.method)) notes.push("# WARNING: unusual method");

  const headers: Header[] = [];
  let skipped = false;
  for (const h of req.headers) {
    if (h.name.startsWith(":")) continue; // HTTP/2 pseudo-header
    if (!includeCookies && h.name.toLowerCase() === "cookie") continue;
    if (!TOKEN.test(h.name) || h.value.includes("\0")) skipped = true;
    else headers.push(h);
  }
  if (skipped) notes.push("# skipped header with invalid name");

  const body = bodyOf(req);
  const nulBinary = body?.kind === "binary" && body.bytes.includes(0);
  const method = req.method.toUpperCase();
  const implied = body ? method === "POST" : method === "GET";

  const parts = [`curl --url ${shellQuote(req.url.replaceAll("\0", "%00"))}`];
  if (!implied) parts.push(`-X ${shellQuote(req.method)}`);
  for (const h of headers) parts.push(`-H ${shellQuote(`${h.name}: ${h.value}`)}`);
  if (headers.some((h) => h.name.toLowerCase() === "accept-encoding")) parts.push("--compressed");
  if (body?.kind === "text") parts.push(`--data-raw ${shellQuote(body.value)}`);
  else if (body && nulBinary) parts.push("--data-binary @-");
  else if (body) parts.push(`--data-binary $'${hexEscape(body.bytes)}'`);

  let command = parts.join(" \\\n  ");
  // printf %b expands \x00 correctly where $'…' would be cut short.
  if (body?.kind === "binary" && nulBinary) {
    command = `printf '%b' '${hexEscape(body.bytes)}' | ${command}`;
  }
  return [...notes, command].join("\n");
}
