import type { KindKey } from "./types";

/** Family implied by a declared media type. */
export function mimeFamily(mime: string | null): KindKey | null {
  if (mime === null) return null;
  const slash = mime.indexOf("/");
  const type = slash < 0 ? mime : mime.slice(0, slash);
  const sub = slash < 0 ? "" : mime.slice(slash + 1);
  if (type === "image") return "image";
  if (type === "font") return "font";
  if (type === "audio" || type === "video") return "media";
  if (sub === "html" || sub === "xhtml+xml") return "html";
  if (sub === "javascript" || sub === "x-javascript" || sub === "ecmascript") return "js";
  if (sub === "css") return "css";
  if (sub === "x-ndjson" || sub === "ndjson" || sub === "jsonl" || sub === "x-jsonlines") {
    return "ndjson";
  }
  if (sub === "json" || sub.endsWith("+json")) return "json";
  if (sub === "xml" || sub.endsWith("+xml")) return sub === "svg+xml" ? "image" : "xml";
  if (sub === "wasm") return "wasm";
  if (sub === "pdf") return "pdf";
  if (sub === "ogg" || sub === "mp4") return "media";
  if (sub.startsWith("font-") || sub.startsWith("x-font") || sub === "vnd.ms-fontobject") {
    return "font";
  }
  if (sub === "octet-stream") return "binary";
  if (type === "text") return "text";
  return "other";
}

const BINARY_SNIFFS: ReadonlySet<KindKey> = new Set(["image", "pdf", "wasm"]);
const NON_TEXT: ReadonlySet<KindKey> = new Set(["image", "font", "media", "wasm", "pdf"]);

/** Family used for mismatch checks: SVG is XML on the wire, so an XML prolog is expected. */
export function baseFamily(mime: string | null): KindKey | null {
  if (mime !== null && mime.endsWith("+xml")) {
    const fam = mimeFamily(mime);
    return fam === "image" ? "xml" : fam;
  }
  return mimeFamily(mime);
}

/** True when a confident sniff contradicts the declared family. */
export function isMismatch(declared: KindKey | null, sniffed: KindKey | null): boolean {
  if (sniffed === null || sniffed === "binary") return false;
  if (declared === null) return true;
  if (declared === sniffed) return false;
  if (declared === "binary" || declared === "other") return false;
  if (BINARY_SNIFFS.has(sniffed)) return true;
  if (sniffed === "json")
    return (
      declared === "html" || declared === "xml" || declared === "css" || NON_TEXT.has(declared)
    );
  if (sniffed === "html")
    return declared === "json" || declared === "js" || declared === "css" || NON_TEXT.has(declared);
  if (sniffed === "xml") return declared === "json" || declared === "js" || declared === "css";
  return false;
}
