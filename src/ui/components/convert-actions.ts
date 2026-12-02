import {
  base64Decode,
  base64Encode,
  hexDecode,
  hexEncode,
  htmlDecode,
  htmlEncode,
  jwtDecode,
  type Result,
  urlDecode,
  urlEncode,
} from "../../shared/convert";

export type ConvertAction = {
  label: string;
  run: (text: string) => Result;
  /** Show the result instead of replacing the selection. */
  inspectOnly?: boolean;
};

export const convertActions: readonly ConvertAction[] = [
  { label: "Base64 encode", run: base64Encode },
  { label: "Base64 decode", run: base64Decode },
  { label: "Base64 URL-safe encode", run: (s) => base64Encode(s, true) },
  { label: "URL encode (component)", run: urlEncode },
  { label: "URL decode (component)", run: urlDecode },
  { label: "URL encode (form)", run: (s) => urlEncode(s, "form") },
  { label: "URL decode (form)", run: (s) => urlDecode(s, "form") },
  { label: "JWT decode", run: jwtDecode, inspectOnly: true },
  { label: "Hex encode", run: hexEncode },
  { label: "Hex decode", run: hexDecode },
  { label: "HTML entity encode", run: htmlEncode },
  { label: "HTML entity decode", run: htmlDecode },
];
