import { utf8Decode, utf8Encode } from "../http/bytes";

export type Token = { text: string; bytes: Uint8Array };

const LIMIT = 256 * 1024;
const fallbackDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function pushText(bytes: number[], text: string): void {
  for (const b of utf8Encode(text)) bytes.push(b);
}

function finishToken(bytes: number[]): Token {
  const raw = new Uint8Array(bytes);
  return { text: utf8Decode(raw) ?? fallbackDecoder.decode(raw), bytes: raw };
}

const ANSI_SIMPLE: Record<string, string> = {
  a: "\x07",
  b: "\x08",
  e: "\x1b",
  f: "\x0c",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\x0b",
  "\\": "\\",
  "'": "'",
};

function parseAnsiQuote(input: string, start: number, bytes: number[]): number | string {
  let end = start + 2;
  let chunk = "";
  const flushChunk = (): void => {
    if (chunk) {
      pushText(bytes, chunk);
      chunk = "";
    }
  };
  for (; end < input.length && input[end] !== "'"; end++) {
    const ch = input[end] ?? "";
    if (ch !== "\\") {
      chunk += ch;
      continue;
    }
    const e = input[++end] ?? "";
    const simple = ANSI_SIMPLE[e];
    if (simple !== undefined) {
      chunk += simple;
    } else if (e === "x") {
      const m = /^[\da-fA-F]{1,2}/.exec(input.slice(end + 1, end + 3));
      if (!m) return "invalid ANSI-C hex escape";
      flushChunk();
      bytes.push(parseInt(m[0], 16));
      end += m[0].length;
    } else if (e === "u" || e === "U") {
      const maxLen = e === "u" ? 4 : 8;
      const m = new RegExp(`^[\\da-fA-F]{1,${maxLen}}`).exec(
        input.slice(end + 1, end + 1 + maxLen),
      );
      if (!m) return "invalid ANSI-C unicode escape";
      const cp = parseInt(m[0], 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "invalid ANSI-C unicode escape";
      chunk += String.fromCodePoint(cp);
      end += m[0].length;
    } else if (/[0-7]/.test(e)) {
      const m = /^[0-7]{1,3}/.exec(e + input.slice(end + 1, end + 3))?.[0] ?? e;
      flushChunk();
      bytes.push(parseInt(m, 8) & 255);
      end += m.length - 1;
    } else {
      chunk += `\\${e}`;
    }
  }
  if (end >= input.length) return "unterminated ANSI-C quote";
  flushChunk();
  return end;
}

function parseDoubleQuote(input: string, start: number, bytes: number[]): number | string {
  let end = start + 1;
  let chunk = "";
  for (; end < input.length && input[end] !== '"'; end++) {
    const ch = input[end] ?? "";
    if (ch !== "\\" || end + 1 >= input.length) {
      chunk += ch;
      continue;
    }
    const next = input[end + 1] ?? "";
    if (next === "\n") {
      end++;
    } else if (next === "\r" && input[end + 2] === "\n") {
      end += 2;
    } else if (next === "$" || next === "`" || next === '"' || next === "\\") {
      chunk += next;
      end++;
    } else {
      chunk += "\\";
    }
  }
  if (end >= input.length) return "unterminated double quote";
  pushText(bytes, chunk);
  return end;
}

export function shellTokens(input: string): Token[] | string {
  if (input.length > LIMIT) return "command is too large";
  const out: Token[] = [];
  let bytes: number[] = [];
  let started = false;
  const flush = (): void => {
    if (!started) return;
    out.push(finishToken(bytes));
    bytes = [];
    started = false;
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i] ?? "";
    if (/\s/.test(c)) {
      flush();
      continue;
    }
    if (c === "#" && !started) {
      const nl = input.indexOf("\n", i + 1);
      if (nl < 0) break;
      i = nl;
      continue;
    }
    if (c === "\\" && input[i + 1] === "\n") {
      i++;
      continue;
    }
    if (c === "\\" && input[i + 1] === "\r" && input[i + 2] === "\n") {
      i += 2;
      continue;
    }
    if (c === "|") {
      flush();
      out.push(finishToken([124]));
      continue;
    }
    started = true;
    if (c === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) return "unterminated single quote";
      pushText(bytes, input.slice(i + 1, end));
      i = end;
      continue;
    }
    if (c === '"') {
      const end = parseDoubleQuote(input, i, bytes);
      if (typeof end === "string") return end;
      i = end;
      continue;
    }
    if (c === "$" && input[i + 1] === "'") {
      const end = parseAnsiQuote(input, i, bytes);
      if (typeof end === "string") return end;
      i = end;
      continue;
    }
    if (c === "\\" && i + 1 < input.length) {
      const ch = String.fromCodePoint(input.codePointAt(i + 1) ?? 0);
      pushText(bytes, ch);
      i += ch.length;
    } else {
      const ch = String.fromCodePoint(input.codePointAt(i) ?? 0);
      pushText(bytes, ch);
      if (ch.length === 2) i++;
    }
  }
  flush();
  return out;
}

const PRINTF_ESCAPES: Record<string, number> = {
  "\\": 92,
  b: 8,
  n: 10,
  r: 13,
  t: 9,
};

export function printfBytes(value: string): Uint8Array | null {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== "\\") {
      const ch = String.fromCodePoint(value.codePointAt(i) ?? 0);
      if (ch.length === 2) i++;
      pushText(bytes, ch);
      continue;
    }
    const slice = value.slice(i, i + 5);
    const oct = /^\\0([0-7]{0,3})/.exec(slice);
    if (oct) {
      bytes.push(oct[1] ? parseInt(oct[1], 8) & 255 : 0);
      i += oct[0].length - 1;
    } else if (/^\\[1-7]/.test(slice)) {
      return null;
    } else {
      const esc = PRINTF_ESCAPES[value[i + 1] ?? ""];
      if (esc === undefined) return null;
      bytes.push(esc);
      i++;
    }
  }
  return new Uint8Array(bytes);
}
