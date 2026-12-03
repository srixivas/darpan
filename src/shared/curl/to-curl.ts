import { base64ToBytes, utf8Decode, utf8Encode } from "../http/bytes";
import type { Header, HttpRequest } from "../http/types";
import type { CredentialRules } from "../credentials";
import { redactRequest } from "../redact";

// RFC 9110 token. Anything else in a method or header name is not safe to show as a plain word.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// C0 controls except tab/LF, DEL and C1 controls (ESC, CSI...). A terminal can act on these when pasted.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

const hex = (b: number): string => `\\x${b.toString(16).padStart(2, "0")}`;

/** ANSI-C quoting for text: controls become \xHH so nothing raw reaches the terminal. */
function ansiText(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "'") out += "\\x27";
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    // C1 code points go out as their UTF-8 bytes: \u escapes are missing from older bash.
    else if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) out += [...utf8Encode(ch)].map(hex).join("");
    else out += ch;
  }
  return `$'${out}'`;
}

function shellQuote(s: string): string {
  return UNSAFE.test(s) ? ansiText(s) : `'${s.replaceAll("'", "'\\''")}'`;
}

const printable = (b: number): boolean => b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c;

/** Every non-printable byte, quote and backslash as \xHH, for `$'…'`. */
function hexEscape(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += printable(b) ? String.fromCharCode(b) : hex(b);
  return out;
}

/**
 * The same as POSIX `printf %b` octal (\0ddd, always three digits so a following digit stays
 * literal): unlike \xHH it works in dash/sh as well as bash and zsh.
 */
function octalEscape(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += printable(b) ? String.fromCharCode(b) : `\\0${b.toString(8).padStart(3, "0")}`;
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

/**
 * Secrets (credential headers, URL parts and body fields) are redacted unless `includeSecrets` is
 * set. A body that cannot be checked is replaced by a placeholder, with a note saying so.
 */
export function toCurl(
  source: HttpRequest,
  opts: { includeSecrets?: boolean; rules?: CredentialRules } = {},
): string {
  const notes: string[] = [];
  let req = source;
  if (opts.includeSecrets !== true) {
    const r = redactRequest(source, opts.rules);
    req = r.request;
    if (r.bodyOmitted) notes.push("# body omitted: it could not be checked for secrets");
  }
  if (!TOKEN.test(req.method)) notes.push("# WARNING: unusual method");

  const headers: Header[] = [];
  let skipped = false;
  for (const h of req.headers) {
    if (h.name.startsWith(":")) continue; // HTTP/2 pseudo-header
    // curl computes the length of the body it sends.
    if (h.name.toLowerCase() === "content-length") continue;
    if (!TOKEN.test(h.name) || h.value.includes("\0")) skipped = true;
    else headers.push(h);
  }
  if (skipped) notes.push("# skipped header with invalid name");
  if (req.body?.unavailable !== undefined) notes.push("# WARNING: body not included");
  else if (req.body?.truncated) notes.push("# WARNING: body truncated");

  const body = bodyOf(req);
  const nulBinary = body?.kind === "binary" && body.bytes.includes(0);
  const method = req.method.toUpperCase();
  const implied = body ? method === "POST" : method === "GET";

  const parts = [`curl --url ${shellQuote(req.url.replaceAll("\0", "%00"))}`];
  if (!implied) parts.push(`-X ${shellQuote(req.method.replaceAll("\0", "%00"))}`);
  for (const h of headers) parts.push(`-H ${shellQuote(`${h.name}: ${h.value}`)}`);
  if (headers.some((h) => h.name.toLowerCase() === "accept-encoding")) parts.push("--compressed");
  if (body?.kind === "text") parts.push(`--data-raw ${shellQuote(body.value)}`);
  else if (body && nulBinary) parts.push("--data-binary @-");
  else if (body) parts.push(`--data-binary $'${hexEscape(body.bytes)}'`);

  let command = parts.join(" \\\n  ");
  // printf %b expands \0000 correctly where $'…' would be cut short.
  if (body?.kind === "binary" && nulBinary) {
    command = `printf '%b' '${octalEscape(body.bytes)}' | ${command}`;
  }
  return [...notes, command].join("\n");
}
