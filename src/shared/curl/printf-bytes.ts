import { pushText } from "./push-text";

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
