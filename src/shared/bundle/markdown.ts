import { base64ToBytes, utf8Decode } from "../http/bytes";
import type { Header } from "../http/types";
import type { Bundle, BundleBody } from "./types";

/** A fence longer than any backtick run in `text`, so a body cannot close it early. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** One line of inline code: whitespace collapsed, backtick run longer than any inside. */
function inline(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const fence = "`".repeat(Math.max(0, ...(flat.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  return `${fence} ${flat} ${fence}`;
}

function codeBlock(text: string): string {
  const fence = fenceFor(text);
  return `${fence}\n${text}\n${fence}`;
}

function headerBlock(headers: readonly Header[]): string {
  return headers.length === 0
    ? "_no headers_"
    : codeBlock(headers.map((h) => `${h.name}: ${h.value}`).join("\n"));
}

function bodyBlock(body: BundleBody | undefined): string {
  if (!body) return "_no body_";
  if ("omitted" in body) {
    const size = body.bytes === undefined ? "" : `, ${body.bytes} bytes`;
    const why = body.reason === undefined ? "" : `: ${body.reason}`;
    return `_body omitted (${body.omitted}${size}${why})_`;
  }
  return codeBlock(utf8Decode(base64ToBytes(body.data)) ?? "");
}

/** Readable rendering of the same redacted data; it never sees anything the JSON does not hold. */
export function renderMarkdown(bundle: Bundle): string {
  const s = bundle.summary;
  const out = [
    "# Darpan bundle",
    "",
    `Format ${bundle.format} v${bundle.version}, exported ${bundle.exportedAt}. Secrets are redacted.`,
    `${s.entries} exchange(s); ${s.secretsRedacted} secret value(s) replaced; ${s.bodiesOmitted} body(ies) omitted; ${s.headersOmitted} malformed header(s) omitted; ${s.bodiesNotLoaded} not loaded in History; ${s.excludedIncognitoOrUnknown} capture(s) excluded: incognito or unknown.`,
  ];
  for (const e of bundle.entries) {
    out.push(
      "",
      `## ${e.index}. ${inline(`${e.request.method} ${e.request.url}`)}`,
      "",
      "### Request",
      "",
    );
    out.push(headerBlock(e.request.headers), "", bodyBlock(e.request.body), "", "### Response", "");
    if (e.response) {
      out.push(
        `${e.response.httpVersion} ${e.response.status} ${e.response.statusText}`.trim(),
        "",
        headerBlock(e.response.headers),
        "",
        bodyBlock(e.response.body),
      );
    } else {
      out.push(e.error ? `no response: ${inline(e.error)}` : "_no response_");
    }
  }
  return `${out.join("\n")}\n`;
}
