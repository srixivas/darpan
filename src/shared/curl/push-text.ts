import { utf8Encode } from "../http/bytes";

export function pushText(bytes: number[], text: string): void {
  for (const b of utf8Encode(text)) bytes.push(b);
}
