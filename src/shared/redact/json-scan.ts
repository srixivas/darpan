import type { CredentialRules } from "../credentials";
import { isSecretKey } from "./key-match";

export const MAX_JSON_DEPTH = 20;

export type Span = { start: number; end: number };

const WS = /[ \t\r\n]/;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS = ["true", "false", "null"];

/**
 * Linear validating scan of one JSON document. Returns the source spans of values whose key looks
 * like a credential, or null when the text is not valid JSON or is nested deeper than the cap.
 * Working on the original text (no parse and stringify) keeps big integers, key order and
 * `__proto__` exactly as the user captured them.
 */
export function scanJsonSecrets(src: string, rules?: CredentialRules): Span[] | null {
  const spans: Span[] = [];
  let i = 0;

  const skipWs = (): void => {
    while (i < src.length && WS.test(src[i] as string)) i++;
  };

  function readString(): string | null {
    const start = i;
    if (src[i] !== '"') return null;
    i++;
    while (i < src.length) {
      const c = src[i] as string;
      if (c === '"') {
        i++;
        try {
          return JSON.parse(src.slice(start, i)) as string;
        } catch {
          return null;
        }
      }
      if (c < " ") return null;
      i += c === "\\" ? 2 : 1;
    }
    return null;
  }

  function readValue(depth: number): boolean {
    if (depth > MAX_JSON_DEPTH) return false;
    skipWs();
    const c = src[i];
    if (c === '"') return readString() !== null;
    if (c === "{") return readObject(depth);
    if (c === "[") return readArray(depth);
    const lit = LITERALS.find((l) => src.startsWith(l, i));
    if (lit) {
      i += lit.length;
      return true;
    }
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(src);
    if (!m) return false;
    i += m[0].length;
    return true;
  }

  function readArray(depth: number): boolean {
    i++;
    skipWs();
    if (src[i] === "]") return (i++, true);
    for (;;) {
      if (!readValue(depth + 1)) return false;
      skipWs();
      if (src[i] === ",") i++;
      else if (src[i] === "]") return (i++, true);
      else return false;
    }
  }

  function readObject(depth: number): boolean {
    i++;
    skipWs();
    if (src[i] === "}") return (i++, true);
    for (;;) {
      skipWs();
      const key = readString();
      if (key === null) return false;
      skipWs();
      if (src[i] !== ":") return false;
      i++;
      skipWs();
      const start = i;
      if (!readValue(depth + 1)) return false;
      if (isSecretKey(key, rules)) spans.push({ start, end: i });
      skipWs();
      if (src[i] === ",") i++;
      else if (src[i] === "}") return (i++, true);
      else return false;
    }
  }

  if (!readValue(0)) return null;
  skipWs();
  if (i !== src.length) return null;
  // A secret nested inside another secret value is covered by the outer span.
  return spans
    .filter(
      (s) =>
        !spans.some(
          (o) =>
            o !== s && o.start <= s.start && s.end <= o.end && o.end - o.start > s.end - s.start,
        ),
    )
    .sort((a, b) => a.start - b.start);
}
