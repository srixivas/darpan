import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, isLikelyText, toHex, utf8Decode, utf8Encode } from "./bytes";

describe("base64", () => {
  it("round-trips all 256 byte values", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });

  it("round-trips a 3 MB buffer", () => {
    const N = 3 * 1024 * 1024;
    const bytes = new Uint8Array(N);
    for (let i = 0; i < N; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const out = base64ToBytes(bytesToBase64(bytes));
    expect(out.length).toBe(N);
    let firstMismatch = -1;
    for (let i = 0; i < N; i++) {
      if (out[i] !== bytes[i]) {
        firstMismatch = i;
        break;
      }
    }
    expect(firstMismatch).toBe(-1);
  });

  it("handles empty input", () => {
    expect(bytesToBase64(new Uint8Array())).toBe("");
    expect(base64ToBytes("")).toEqual(new Uint8Array());
  });
});

describe("utf8", () => {
  it("returns null for invalid UTF-8", () => {
    expect(utf8Decode(new Uint8Array([0xff, 0xfe]))).toBeNull();
  });

  it("round-trips emoji", () => {
    expect(utf8Decode(utf8Encode("hi 😀"))).toBe("hi 😀");
  });
});

describe("isLikelyText", () => {
  it("is false for a PNG header", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
    expect(isLikelyText(png)).toBe(false);
  });

  it("is true for JSON", () => {
    expect(isLikelyText(utf8Encode('{"a":[1,2,"é"]}\n'))).toBe(true);
  });

  it("is false when NUL is present and true for empty", () => {
    expect(isLikelyText(new Uint8Array([0x61, 0, 0x62]))).toBe(false);
    expect(isLikelyText(new Uint8Array())).toBe(true);
  });
});

describe("toHex", () => {
  it("formats 20 bytes into 2 lines with an ASCII gutter", () => {
    const bytes = utf8Encode("HTTP/1.1 200 OK\r\n\u0001\u0002");
    const lines = toHex(bytes.subarray(0, 20)).split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "00000000  48 54 54 50 2f 31 2e 31 20 32 30 30 20 4f 4b 0d  |HTTP/1.1 200 OK.|",
    );
    expect(lines[1]?.startsWith("00000010  0a 01 02")).toBe(true);
    expect(lines[1]?.endsWith("|...|")).toBe(true);
  });

  it("honors offset and length", () => {
    expect(toHex(utf8Encode("abcdef"), 2, 2)).toBe(`00000002  ${"63 64".padEnd(47)}  |cd|`);
  });
});
