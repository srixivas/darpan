/** Longest regex source a scope rule may use. */
export const MAX_REGEX_CHARS = 512;

const BOUNDS = /^\{(\d+)(?:,(\d*))?\}/;

type Frame = { alt: boolean; quant: boolean };
type Atom = { kind: "group"; frame: Frame } | { kind: "backref" } | { kind: "plain" } | null;

/**
 * Why a JS regex source may backtrack catastrophically, or null. Scope rules run in the service
 * worker on every pause, so a slow rule stalls interception. Conservative by design: any group
 * repeated more than once may hold neither alternation nor a quantifier (star height 1), and a
 * backreference may not be repeated. `maxRepeats` additionally bounds how many repeating
 * quantifiers (`*`, `+`, `{n,m}` with m > 1) may appear: `a*a*a*a*b` has no nesting yet backtracks
 * polynomially in the input length. A malformed source is walked safely; RegExp reports its syntax.
 */
export function regexRisk(source: string, maxRepeats = Infinity): string | null {
  if (source.length > MAX_REGEX_CHARS) return `longer than ${MAX_REGEX_CHARS} characters`;
  const stack: Frame[] = [{ alt: false, quant: false }];
  const top = (): Frame => stack[stack.length - 1] as Frame;
  let atom: Atom = null;
  let repeats = 0;
  let i = 0;
  while (i < source.length) {
    const c = source[i] as string;
    const q = quantifier(source, i);
    if (q) {
      if (q.repeats && atom?.kind === "group" && atom.frame.alt)
        return "may be too slow (repeated group with alternation)";
      if (q.repeats && atom?.kind === "group" && atom.frame.quant)
        return "may be too slow (nested quantifier)";
      if (q.repeats && atom?.kind === "backref") return "may be too slow (repeated backreference)";
      if (q.repeats && ++repeats > maxRepeats) {
        return `may be too slow (more than ${maxRepeats} repeating quantifiers)`;
      }
      top().quant = true;
      atom = null;
      i = q.end;
      continue;
    }
    if (c === "\\") {
      const next = source[i + 1] ?? "";
      const close = next === "k" && source[i + 2] === "<" ? source.indexOf(">", i) : -1;
      atom = /[1-9]/.test(next) || close > 0 ? { kind: "backref" } : { kind: "plain" };
      i = close > 0 ? close + 1 : i + 2;
      continue;
    }
    if (c === "[") {
      i = classEnd(source, i);
      atom = { kind: "plain" };
      continue;
    }
    if (c === "(") {
      stack.push({ alt: false, quant: false });
      atom = null;
      i = groupBodyStart(source, i);
      continue;
    }
    if (c === ")" && stack.length > 1) {
      const frame = stack.pop() as Frame;
      // What a group holds counts for every group around it.
      top().alt ||= frame.alt;
      top().quant ||= frame.quant;
      atom = { kind: "group", frame };
      i++;
      continue;
    }
    if (c === "|") top().alt = true;
    atom = c === "|" ? null : { kind: "plain" };
    i++;
  }
  return null;
}

/** A quantifier starting at `i`: where it ends (lazy `?` included) and whether it repeats. */
function quantifier(s: string, i: number): { end: number; repeats: boolean } | null {
  const c = s[i];
  let end: number;
  let repeats: boolean;
  if (c === "*" || c === "+" || c === "?") {
    end = i + 1;
    repeats = c !== "?";
  } else if (c === "{") {
    const m = BOUNDS.exec(s.slice(i));
    if (!m) return null; // a lone `{` is a literal
    const min = Number(m[1]);
    const max = m[2] === undefined ? min : m[2] === "" ? Infinity : Number(m[2]);
    end = i + m[0].length;
    repeats = max > 1;
  } else return null;
  if (s[end] === "?") end++;
  return { end, repeats };
}

/** Index after the class that opens at `i`; `]` right after `[` or `[^` belongs to JS's `[]`/`[^]`. */
function classEnd(s: string, i: number): number {
  let j = i + 1;
  if (s[j] === "^") j++;
  while (j < s.length && s[j] !== "]") j += s[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** Index after the group prefix: `(`, `(?:`, `(?=`, `(?!`, `(?<=`, `(?<!` or `(?<name>`. */
function groupBodyStart(s: string, i: number): number {
  if (s[i + 1] !== "?") return i + 1;
  if (s[i + 2] === "<" && s[i + 3] !== "=" && s[i + 3] !== "!") {
    const close = s.indexOf(">", i);
    return close < 0 ? i + 3 : close + 1;
  }
  return s[i + 2] === "<" ? i + 4 : i + 3;
}
