import type { ParamSpan } from "./types";

export type JsonPathSegment = string | number;

const SIMPLE_KEY_RE = /^[^.[\]"]+$/;

/** Formats JSON path segments into `a.b[0].c` notation (quoting keys that contain `.` or `[`). */
export function formatJsonPath(segments: readonly JsonPathSegment[]): string {
  let out = "";
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === undefined) continue;
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else if (seg.length > 0 && SIMPLE_KEY_RE.test(seg)) {
      out += i === 0 ? seg : `.${seg}`;
    } else {
      out += `[${JSON.stringify(seg)}]`;
    }
  }
  return out;
}

function skipWhitespace(s: string, pos: number): number {
  while (pos < s.length) {
    const c = s.charCodeAt(pos);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) pos++;
    else break;
  }
  return pos;
}

function scanJsonStringEnd(s: string, startQuote: number): number {
  let i = startQuote + 1;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 0x5c) {
      i += 2;
      continue;
    }
    if (c === 0x22) return i + 1;
    i++;
  }
  return s.length;
}

function scanJsonPrimitiveEnd(s: string, start: number): number {
  let i = start;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (
      c === 0x20 ||
      c === 0x09 ||
      c === 0x0a ||
      c === 0x0d ||
      c === 0x2c ||
      c === 0x7d ||
      c === 0x5d
    ) {
      break;
    }
    i++;
  }
  return i;
}

function skipJsonSubtree(s: string, openPos: number): number {
  let depth = 0;
  let i = openPos;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"') {
      i = scanJsonStringEnd(s, i);
      continue;
    }
    if (ch === "{" || ch === "[") {
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      if (depth <= 0) return i + 1;
    }
    i++;
  }
  return s.length;
}

type Frame =
  | {
      kind: "object";
      phase: "key_or_end" | "colon" | "value" | "comma_or_end";
      pendingKey: string;
    }
  | { kind: "array"; phase: "value_or_end" | "comma_or_end"; index: number };

/**
 * Linear-time scanner mapping formatted leaf JSON paths to UTF-16 byte spans in `body`.
 * Skips over-deep subtrees without aborting subsequent siblings, and stops at `maxParams`.
 */
export function scanJsonLeafSpans(
  body: string,
  baseOffset: number,
  maxDepth: number,
  maxParams: number,
): Map<string, ParamSpan> {
  const spans = new Map<string, ParamSpan>();
  if (maxParams <= 0) return spans;
  const stack: Frame[] = [];
  const path: JsonPathSegment[] = [];
  let pos = skipWhitespace(body, 0);
  let count = 0;

  while (pos < body.length && count < maxParams) {
    const top = stack[stack.length - 1];
    if (top?.kind === "object") {
      if (top.phase === "key_or_end") {
        if (body[pos] === "}") {
          stack.pop();
          pos = skipWhitespace(body, pos + 1);
          const parent = stack[stack.length - 1];
          if (parent) {
            path.pop();
            parent.phase = "comma_or_end";
          }
          continue;
        }
        if (body[pos] === '"') {
          const end = scanJsonStringEnd(body, pos);
          try {
            const decoded: unknown = JSON.parse(body.slice(pos, end));
            top.pendingKey = typeof decoded === "string" ? decoded : "";
          } catch {
            return spans;
          }
          top.phase = "colon";
          pos = skipWhitespace(body, end);
          continue;
        }
        return spans;
      }
      if (top.phase === "colon") {
        if (body[pos] !== ":") return spans;
        top.phase = "value";
        path.push(top.pendingKey);
        pos = skipWhitespace(body, pos + 1);
        continue;
      }
      if (top.phase === "comma_or_end") {
        if (body[pos] === ",") {
          top.phase = "key_or_end";
          pos = skipWhitespace(body, pos + 1);
          continue;
        }
        if (body[pos] === "}") {
          stack.pop();
          pos = skipWhitespace(body, pos + 1);
          const parent = stack[stack.length - 1];
          if (parent) {
            path.pop();
            parent.phase = "comma_or_end";
          }
          continue;
        }
        return spans;
      }
    } else if (top?.kind === "array") {
      if (top.phase === "value_or_end") {
        if (body[pos] === "]") {
          stack.pop();
          pos = skipWhitespace(body, pos + 1);
          const parent = stack[stack.length - 1];
          if (parent) {
            path.pop();
            parent.phase = "comma_or_end";
          }
          continue;
        }
        path.push(top.index);
      } else {
        if (body[pos] === ",") {
          top.index += 1;
          top.phase = "value_or_end";
          pos = skipWhitespace(body, pos + 1);
          continue;
        }
        if (body[pos] === "]") {
          stack.pop();
          pos = skipWhitespace(body, pos + 1);
          const parent = stack[stack.length - 1];
          if (parent) {
            path.pop();
            parent.phase = "comma_or_end";
          }
          continue;
        }
        return spans;
      }
    }

    const ch = body[pos];
    if (ch === "{" || ch === "[") {
      const nextDepth = stack.length + 1;
      if (nextDepth > maxDepth) {
        pos = skipWhitespace(body, skipJsonSubtree(body, pos));
        const parent = stack[stack.length - 1];
        if (!parent) break;
        path.pop();
        parent.phase = "comma_or_end";
        continue;
      }
      stack.push(
        ch === "{"
          ? { kind: "object", phase: "key_or_end", pendingKey: "" }
          : { kind: "array", phase: "value_or_end", index: 0 },
      );
      pos = skipWhitespace(body, pos + 1);
      continue;
    }

    const end = ch === '"' ? scanJsonStringEnd(body, pos) : scanJsonPrimitiveEnd(body, pos);
    if (path.length > 0) {
      spans.set(formatJsonPath(path), { start: baseOffset + pos, end: baseOffset + end });
      count++;
    }
    pos = skipWhitespace(body, end);
    const parent = stack[stack.length - 1];
    if (!parent) break;
    path.pop();
    parent.phase = "comma_or_end";
  }

  return spans;
}
