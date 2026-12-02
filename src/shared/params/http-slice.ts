import type { Header } from "../http/types";
import type { ParamMessageKind, ParamParseInput, ParamSpan } from "./types";

export type BlankLineSpan = {
  start: number;
  end: number;
};

/** Finds the first HTTP head/body blank-line separator in O(n) time without regex backtracking. */
export function findBlankLine(raw: string): BlankLineSpan | null {
  let pos = 0;
  while (pos < raw.length) {
    const nl = raw.indexOf("\n", pos);
    if (nl === -1) return null;
    const lineStart = nl > 0 && raw[nl - 1] === "\r" ? nl - 1 : nl;
    const next = raw[nl + 1];
    if (next === "\n") {
      return { start: lineStart, end: nl + 2 };
    }
    if (next === "\r" && raw[nl + 2] === "\n") {
      return { start: lineStart, end: nl + 3 };
    }
    pos = nl + 1;
  }
  return null;
}

export function detectLineEnding(raw: string): "\r\n" | "\n" {
  const nl = raw.indexOf("\n");
  if (nl > 0 && raw[nl - 1] === "\r") return "\r\n";
  return nl >= 0 ? "\n" : "\r\n";
}

function stripTrailingLineEnd(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n") || text.endsWith("\r")) return text.slice(0, -1);
  return text;
}

function findFirstLineBreak(text: string): { lineEnd: number; nextStart: number } {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\r") {
      return { lineEnd: i, nextStart: text[i + 1] === "\n" ? i + 2 : i + 1 };
    }
    if (ch === "\n") {
      return { lineEnd: i, nextStart: i + 1 };
    }
  }
  return { lineEnd: text.length, nextStart: -1 };
}

function isStartLineSeparator(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function parseStartLineTarget(startLine: string): { target: string; offset: number } | null {
  let i = 0;
  while (i < startLine.length && !isStartLineSeparator(startLine[i])) i++;
  if (i === 0 || i >= startLine.length) return null;
  if (startLine[i] === "\r" || startLine[i] === "\n") return null;
  while (i < startLine.length && (startLine[i] === " " || startLine[i] === "\t")) i++;
  const start = i;
  while (i < startLine.length && !isStartLineSeparator(startLine[i])) i++;
  if (i <= start) return null;
  return { target: startLine.slice(start, i), offset: start };
}

function parseTolerantHeaders(headerBlock: string): Header[] {
  if (headerBlock === "") return [];
  const headers: Header[] = [];
  let pos = 0;

  while (pos <= headerBlock.length) {
    let end = pos;
    let nextPos = -1;
    while (end < headerBlock.length) {
      const ch = headerBlock[end];
      if (ch === "\r") {
        nextPos = headerBlock[end + 1] === "\n" ? end + 2 : end + 1;
        break;
      }
      if (ch === "\n") {
        nextPos = end + 1;
        break;
      }
      end++;
    }

    const line = headerBlock.slice(pos, end);
    if (line !== "" && !line.startsWith(" ") && !line.startsWith("\t")) {
      const colon = line.indexOf(":");
      if (colon > 0) {
        headers.push({
          name: line.slice(0, colon).trim(),
          value: line.slice(colon + 1).trim(),
        });
      }
    }

    if (nextPos === -1) break;
    pos = nextPos;
  }

  return headers;
}

/** Slices a raw HTTP request or response into start-line target, headers, and body with exact offsets. */
export function sliceRawHttp(
  raw: string,
  opts?: { kind?: ParamMessageKind; maxParams?: number; maxDepth?: number },
): ParamParseInput {
  const sep = findBlankLine(raw);
  const head = sep ? raw.slice(0, sep.start) : stripTrailingLineEnd(raw);
  const bodyOffset = sep ? sep.end : raw.length;
  const body = sep ? raw.slice(sep.end) : "";

  const first = findFirstLineBreak(head);
  const startLine = head.slice(0, first.lineEnd);
  const kind: ParamMessageKind =
    opts?.kind ?? (/^HTTP\//i.test(startLine) ? "response" : "request");
  const headerBlock = first.nextStart === -1 ? "" : head.slice(first.nextStart);
  const headers = parseTolerantHeaders(headerBlock);

  const result: ParamParseInput = {
    raw,
    kind,
    headers,
    body,
    bodyOffset,
  };
  if (kind === "request") {
    const targetInfo = parseStartLineTarget(startLine);
    if (targetInfo) {
      result.target = targetInfo.target;
      result.targetOffset = targetInfo.offset;
    }
  }
  if (opts?.maxParams !== undefined) result.maxParams = opts.maxParams;
  if (opts?.maxDepth !== undefined) result.maxDepth = opts.maxDepth;
  return result;
}

/** Replaces the HTTP body in a raw message while preserving start line and headers verbatim. */
export function spliceRawBody(raw: string, nextBody: string): string {
  const sep = findBlankLine(raw);
  if (sep) return raw.slice(0, sep.end) + nextBody;
  if (nextBody === "") return raw;
  const eol = detectLineEnding(raw);
  const head = stripTrailingLineEnd(raw);
  return head === "" ? nextBody : `${head}${eol}${eol}${nextBody}`;
}

/** Updates HTTP headers while preserving start line, blank-line separator, and body verbatim. */
export function spliceRawHeaders(raw: string, transform: (headers: Header[]) => Header[]): string {
  const sep = findBlankLine(raw);
  const eol = detectLineEnding(raw);
  const head = sep ? raw.slice(0, sep.start) : stripTrailingLineEnd(raw);
  const first = findFirstLineBreak(head);
  const startLine = head.slice(0, first.lineEnd);
  const headerBlock = first.nextStart === -1 ? "" : head.slice(first.nextStart);
  const nextHeaders = transform(parseTolerantHeaders(headerBlock));
  const lines = startLine === "" ? [] : [startLine];
  for (const h of nextHeaders) lines.push(`${h.name}: ${h.value}`);
  const nextHead = lines.join(eol);

  if (sep) return nextHead + raw.slice(sep.start);
  if (raw.endsWith("\r\n")) return `${nextHead}\r\n`;
  if (raw.endsWith("\n")) return `${nextHead}\n`;
  if (raw.endsWith("\r")) return `${nextHead}\r`;
  return nextHead;
}

/**
 * Converts a UTF-16 span in `raw` to CodeMirror's LF-normalized document offsets
 * (where every `\r\n` sequence occupies 1 code unit instead of 2).
 */
export function rawSpanToLfSpan(raw: string, span: ParamSpan): ParamSpan {
  const start = Math.max(0, Math.min(span.start, raw.length));
  const end = Math.max(start, Math.min(span.end, raw.length));
  let crBeforeStart = 0;
  for (let i = 0; i < start; i++) {
    if (raw[i] === "\r" && raw[i + 1] === "\n") crBeforeStart++;
  }
  let crInside = 0;
  for (let i = start; i < end; i++) {
    if (raw[i] === "\r" && raw[i + 1] === "\n") crInside++;
  }
  return {
    start: start - crBeforeStart,
    end: end - crBeforeStart - crInside,
  };
}

export type ParsedContentType = {
  mediaType: string;
  params: Map<string, string>;
};

function unquoteParamValue(raw: string): string {
  if (!raw.startsWith('"')) return raw.trim();
  let out = "";
  let escaped = false;
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === undefined) break;
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') return out;
    out += ch;
  }
  return out;
}

/** Splits Content-Type or Content-Disposition header parameters in O(n) time respecting quotes. */
export function parseHeaderParams(headerValue: string | undefined): ParsedContentType {
  const params = new Map<string, string>();
  if (!headerValue) return { mediaType: "", params };

  const segments: string[] = [];
  let start = 0;
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < headerValue.length; i++) {
    const ch = headerValue[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inQuotes) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === ";" && !inQuotes) {
      segments.push(headerValue.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(headerValue.slice(start));

  const mediaType = (segments[0] ?? "").trim().toLowerCase();
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    const eq = seg.indexOf("=");
    if (eq <= 0) continue;
    const key = seg.slice(0, eq).trim().toLowerCase();
    const rawVal = seg.slice(eq + 1).trim();
    if (!params.has(key)) {
      params.set(key, unquoteParamValue(rawVal));
    }
  }
  return { mediaType, params };
}
