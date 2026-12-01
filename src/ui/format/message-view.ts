import {
  base64ToBytes,
  getHeader,
  isLikelyText,
  serializeRequest,
  serializeResponse,
  toHex,
  utf8Decode,
  type HttpRequest,
  type HttpResponse,
} from "../../shared/http";
import { prettyPrint } from "./pretty";

export type Language = "json" | "html" | "xml" | "none";

export type MessageView = {
  /** Start line and headers. */
  head: string;
  raw: string;
  pretty: string;
  hex: string;
  /** Binary bodies default to the hex view. */
  binary: boolean;
  language: Language;
  /** Visible note when the body is incomplete or missing. */
  marker?: string | undefined;
};

type Input =
  { kind: "request"; message: HttpRequest } | { kind: "response"; message: HttpResponse };

// Hex of a multi-megabyte body would freeze the editor; show the first slice only.
const HEX_LIMIT = 256 * 1024;

function languageFor(mime: string): Language {
  if (/json/.test(mime)) return "json";
  if (/html/.test(mime)) return "html";
  if (/xml/.test(mime)) return "xml";
  return "none";
}

export function buildMessageView(input: Input): MessageView {
  const { message } = input;
  const full =
    input.kind === "request" ? serializeRequest(input.message) : serializeResponse(input.message);
  const head = full.slice(0, full.indexOf("\r\n\r\n"));
  const mime =
    (getHeader(message.headers, "Content-Type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const body = message.body;

  if (!body || body.unavailable !== undefined) {
    const marker =
      body?.unavailable !== undefined ? `Body unavailable: ${body.unavailable}` : undefined;
    return { head, raw: "", pretty: "", hex: "", binary: false, language: "none", marker };
  }

  const bytes = base64ToBytes(body.base64);
  const binary = bytes.length > 0 && !isLikelyText(bytes);
  const text = binary ? "" : (utf8Decode(bytes) ?? "");
  const hexNote =
    bytes.length > HEX_LIMIT ? `\n… ${bytes.length - HEX_LIMIT} more bytes not shown` : "";
  return {
    head,
    raw: binary ? `[binary body: ${bytes.length} bytes — switch to hex]` : text,
    pretty: binary ? "" : prettyPrint(text, mime),
    hex: toHex(bytes, 0, HEX_LIMIT) + hexNote,
    binary,
    language: languageFor(mime),
    marker: body.truncated ? "Body truncated: only part of it was captured" : undefined,
  };
}
