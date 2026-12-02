import { MAX_JSON_DEPTH } from "./json-flatten";
import type { JsonPathSegment } from "./json-spans";

export const MAX_JSON_ARRAY_INDEX = 10_000;

function isSimplePathKey(s: string): boolean {
  return (
    s.length > 0 && !s.includes(".") && !s.includes("[") && !s.includes("]") && !s.includes('"')
  );
}

function readBareSegment(input: string, start: number): { key: string; nextIndex: number } | null {
  let end = start;
  while (end < input.length && input[end] !== "." && input[end] !== "[") {
    if (input[end] === "]" || input[end] === '"') return null;
    end++;
  }
  const key = input.slice(start, end);
  return isSimplePathKey(key) ? { key, nextIndex: end } : null;
}

function readBracketSegment(
  input: string,
  start: number,
): { seg: JsonPathSegment; nextIndex: number } | null {
  if (input[start + 1] === '"') {
    let j = start + 2;
    while (j < input.length) {
      if (input[j] === "\\") {
        j += 2;
        continue;
      }
      if (input[j] === '"') break;
      j++;
    }
    if (j >= input.length || input[j + 1] !== "]") return null;
    try {
      const parsed: unknown = JSON.parse(input.slice(start + 1, j + 1));
      if (typeof parsed !== "string") return null;
      const nextIndex = j + 2;
      if (nextIndex < input.length && input[nextIndex] !== "." && input[nextIndex] !== "[") {
        return null;
      }
      return { seg: parsed, nextIndex };
    } catch {
      return null;
    }
  }

  const close = input.indexOf("]", start + 1);
  if (close === -1) return null;
  const idxStr = input.slice(start + 1, close);
  if (!/^(?:0|[1-9]\d*)$/.test(idxStr)) return null;
  const index = Number(idxStr);
  if (!Number.isSafeInteger(index) || index > MAX_JSON_ARRAY_INDEX) return null;
  const nextIndex = close + 1;
  if (nextIndex < input.length && input[nextIndex] !== "." && input[nextIndex] !== "[") {
    return null;
  }
  return { seg: index, nextIndex };
}

/** Parses `a.b[0].c` or `a["k"]` paths while bounding depth and array indices. */
export function parseJsonPath(input: string): JsonPathSegment[] | null {
  if (input === "") return null;
  const segments: JsonPathSegment[] = [];
  let i = 0;

  while (i < input.length) {
    if (segments.length >= MAX_JSON_DEPTH) return null;
    const ch = input[i];
    if (ch === ".") {
      if (i === 0 || i + 1 >= input.length) return null;
      const bare = readBareSegment(input, i + 1);
      if (!bare) return null;
      segments.push(bare.key);
      i = bare.nextIndex;
      continue;
    }
    if (ch === "[") {
      const bracket = readBracketSegment(input, i);
      if (!bracket) return null;
      segments.push(bracket.seg);
      i = bracket.nextIndex;
      continue;
    }
    if (i === 0) {
      const bare = readBareSegment(input, 0);
      if (!bare) return null;
      segments.push(bare.key);
      i = bare.nextIndex;
      continue;
    }
    return null;
  }

  return segments.length > 0 ? segments : null;
}
