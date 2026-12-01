import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { Header, HttpRequest } from "../http/types";

const shellQuote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;

/** ANSI-C quoting keeps every byte visible and safe: printable ASCII as is, the rest as \xNN. */
function ansiC(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    const printable = b >= 0x20 && b < 0x7f && b !== 0x27 && b !== 0x5c;
    out += printable ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`;
  }
  return `$'${out}'`;
}

function bodyArgs(req: HttpRequest): { flag: string; value: string } | null {
  const body = req.body;
  if (!body || body.unavailable !== undefined) return null;
  const bytes = base64ToBytes(body.base64);
  if (bytes.length === 0) return null;
  const text = utf8Decode(bytes);
  return text !== null
    ? { flag: "--data-raw", value: shellQuote(text) }
    : { flag: "--data-binary", value: ansiC(bytes) };
}

export function toCurl(req: HttpRequest, opts: { includeCookies?: boolean } = {}): string {
  const includeCookies = opts.includeCookies ?? true;
  const headers: Header[] = req.headers.filter(
    (h) => !h.name.startsWith(":") && (includeCookies || h.name.toLowerCase() !== "cookie"),
  );
  const body = bodyArgs(req);
  const method = req.method.toUpperCase();
  const implied = body ? method === "POST" : method === "GET";

  const parts = [`curl ${shellQuote(req.url)}`];
  if (!implied) parts.push(`-X ${req.method}`);
  for (const h of headers) parts.push(`-H ${shellQuote(`${h.name}: ${h.value}`)}`);
  if (headers.some((h) => h.name.toLowerCase() === "accept-encoding")) parts.push("--compressed");
  if (body) parts.push(`${body.flag} ${body.value}`);
  return parts.join(" \\\n  ");
}
