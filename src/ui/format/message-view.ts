import { HARD_MAX_BODY_BYTES, isLazyBodyReason, onDemandBody } from "../../shared/lazy-body";
import { formatBytes } from "../tabs/history/columns";
import {
  base64ToBytes,
  getHeader,
  isLikelyText,
  serializeRequest,
  serializeResponse,
  toHex,
  type HttpRequest,
  type HttpResponse,
} from "../../shared/http";
import { prettyPrint } from "./pretty";

export type Language = "json" | "html" | "xml" | "form" | "none";

export type BodyMode = "raw" | "pretty" | "hex";

export type MessageView = {
  /** Start line and headers. */
  head: string;
  /** Binary bodies default to the hex view. */
  binary: boolean;
  language: Language;
  /** Visible note when the body is incomplete, capped or missing. */
  marker?: string | undefined;
  /** Computed on demand: only the active mode is ever built. */
  body: (mode: BodyMode) => string;
  /** The whole message as one document: head, a blank line, then the body for the mode. */
  doc: (mode: BodyMode) => string;
};

type Input =
  | { kind: "request"; message: HttpRequest; bodyIncomplete?: boolean }
  | { kind: "response"; message: HttpResponse; bodyIncomplete?: boolean };

/** Raw and pretty views show at most this many bytes of text. */
export const TEXT_LIMIT = 1024 * 1024;

// Hex of a multi-megabyte body would freeze the editor; show the first slice only.
const SNIFF_BYTES = 8192;
const HEX_LIMIT = 256 * 1024;

function languageFor(mime: string): Language {
  if (/json/.test(mime)) return "json";
  if (/html/.test(mime)) return "html";
  if (/xml/.test(mime)) return "xml";
  if (/x-www-form-urlencoded/.test(mime)) return "form";
  return "none";
}

export function buildMessageView(input: Input): MessageView {
  const view = buildParts(input);
  return { ...view, doc: (mode) => `${view.head}\r\n\r\n${view.body(mode)}` };
}

type Parts = Omit<MessageView, "doc">;

function serializeHead(input: Input): string {
  if (input.kind === "request") {
    const rest = { ...input.message };
    delete rest.body;
    return serializeRequest(rest);
  }
  const rest = { ...input.message };
  delete rest.body;
  return serializeResponse(rest);
}

function buildParts(input: Input): Parts {
  const { message } = input;
  const full = serializeHead(input);
  const head = full.slice(0, full.indexOf("\r\n\r\n"));
  const mime =
    (getHeader(message.headers, "Content-Type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const body = message.body;
  const incomplete = input.bodyIncomplete
    ? "request body incomplete (could not be fully captured)"
    : "";

  if (!body || body.unavailable !== undefined) {
    const reason = body?.unavailable;
    // Only a response body can be fetched again; a request body that is gone is gone.
    const onDemand = input.kind === "response" ? onDemandBody(reason) : undefined;
    const text =
      reason === undefined
        ? ""
        : onDemand?.kind === "unknown"
          ? "Body not loaded: compressed, decoded size unknown."
          : onDemand?.kind === "large"
            ? onDemand.loadable
              ? `Body not loaded: ${formatBytes(onDemand.bytes)} decoded, over the per-entry limit.`
              : `Body not loaded: ${formatBytes(onDemand.bytes)} decoded, over the ${formatBytes(HARD_MAX_BODY_BYTES)} limit.`
            : input.kind === "response" && isLazyBodyReason(reason)
              ? `Body not loaded (${reason}). It loads when the row is opened while its tab is attached.`
              : `Body unavailable: ${reason}`;
    const marker = [text, incomplete].filter(Boolean).join("; ") || undefined;
    return { head, binary: false, language: "none", marker, body: () => "" };
  }

  const bytes = base64ToBytes(body.base64);
  // Sample only the start: scanning megabytes just to classify the body is wasted work.
  const binary = bytes.length > 0 && !isLikelyText(bytes.subarray(0, SNIFF_BYTES));
  const capped = bytes.length > TEXT_LIMIT;
  const notes = [
    incomplete,
    body.truncated ? "Body truncated: only part of it was captured" : "",
    capped ? `Showing first 1 MB of ${(bytes.length / TEXT_LIMIT).toFixed(1)} MB` : "",
  ].filter(Boolean);

  const rawText = (): string =>
    new TextDecoder().decode(capped ? bytes.subarray(0, TEXT_LIMIT) : bytes);
  const build = (mode: BodyMode): string => {
    if (mode === "hex") {
      const more = bytes.length - HEX_LIMIT;
      return toHex(bytes, 0, HEX_LIMIT) + (more > 0 ? `\n… ${more} more bytes not shown` : "");
    }
    if (binary) return `[binary body: ${bytes.length} bytes — switch to hex]`;
    const text = rawText();
    // Pretty-printing a capped body would parse a cut-off document, so fall back to raw.
    if (mode !== "pretty" || capped) return text;
    try {
      return prettyPrint(text, mime);
    } catch {
      return text;
    }
  };
  const cache = new Map<BodyMode, string>();
  return {
    head,
    binary,
    language: languageFor(mime),
    marker: notes.length > 0 ? notes.join("; ") : undefined,
    body: (mode) => {
      const hit = cache.get(mode);
      if (hit !== undefined) return hit;
      const text = build(mode);
      cache.set(mode, text);
      return text;
    },
  };
}
