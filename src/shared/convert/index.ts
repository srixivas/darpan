export type Result = { ok: true; value: string } | { ok: false; error: string };
export type UrlMode = "component" | "form";
const success = (value: string): Result => ({ ok: true, value });
const failure = (error: unknown): Result => ({
  ok: false,
  error: error instanceof Error ? error.message : "Conversion failed",
});
const convert = (fn: () => string): Result => {
  try {
    return success(fn());
  } catch (error) {
    return failure(error);
  }
};

export function base64Encode(input: string, urlSafe = false): Result {
  return convert(() => {
    const bytes = new TextEncoder().encode(input);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const encoded = btoa(binary);
    return urlSafe ? encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") : encoded;
  });
}

export function base64Decode(input: string): Result {
  return convert(() => {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.includes("=")
      ? normalized
      : normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(padded))
      throw new Error("Invalid Base64 input");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  });
}

export function urlEncode(input: string, mode: UrlMode = "component"): Result {
  return convert(() =>
    mode === "form"
      ? encodeURIComponent(input)
          .replace(/%20/g, "+")
          .replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
      : encodeURIComponent(input),
  );
}
export function urlDecode(input: string, mode: UrlMode = "component"): Result {
  return convert(() => decodeURIComponent(mode === "form" ? input.replace(/\+/g, " ") : input));
}

export function hexEncode(input: string): Result {
  return convert(() =>
    Array.from(new TextEncoder().encode(input), (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    ),
  );
}
export function hexDecode(input: string): Result {
  return convert(() => {
    const hex = input.replace(/\s+/g, "");
    if (hex.length % 2 || !/^[\da-f]*$/i.test(hex)) throw new Error("Invalid hex input");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)),
    );
  });
}

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "©",
  reg: "®",
  euro: "€",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};
const htmlNamed: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
export function htmlEncode(input: string): Result {
  return convert(() =>
    Array.from(input, (char) => {
      const codePoint = char.codePointAt(0) ?? 0;
      return htmlNamed[char] ?? (codePoint > 127 ? `&#x${codePoint.toString(16)};` : char);
    }).join(""),
  );
}
export function htmlDecode(input: string): Result {
  return convert(() =>
    input.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (whole, ref: string) => {
      if (ref[0] === "#") {
        const hex = ref[1]?.toLowerCase() === "x";
        const n = Number.parseInt(ref.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      // Lowercase to match the /i regex and guard with Object.hasOwn against prototype keys.
      const key = ref.toLowerCase();
      return Object.hasOwn(entities, key) ? (entities[key] ?? whole) : whole;
    }),
  );
}

export function jwtDecode(token: string): Result {
  return convert(() => {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("JWT must contain three parts");
    const header = parts[0];
    const payload = parts[1];
    if (header === undefined || payload === undefined)
      throw new Error("JWT must contain three parts");
    const decodePart = (part: string): Record<string, unknown> => {
      const decoded = base64Decode(part);
      if (!decoded.ok) throw new Error("Invalid JWT JSON");
      const value: unknown = JSON.parse(decoded.value);
      if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new Error("JWT part must be an object");
      return value as Record<string, unknown>;
    };
    const format = (obj: Record<string, unknown>) => {
      for (const claim of ["exp", "iat", "nbf"]) {
        const value = obj[claim];
        if (typeof value === "number" && Number.isFinite(value)) {
          const date = new Date(value * 1000);
          if (!Number.isNaN(date.getTime())) obj[claim] = date.toISOString();
        }
      }
      return JSON.stringify(obj, null, 2);
    };
    return `Header:\n${format(decodePart(header))}\n\nPayload:\n${format(decodePart(payload))}`;
  });
}
