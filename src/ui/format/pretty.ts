const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function isJson(mime: string, text: string): boolean {
  return /json/.test(mime) || (mime === "" && /^\s*[{[]/.test(text));
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Indents tags one per line; inline text between a tag pair stays on the same line. */
function prettyMarkup(text: string): string {
  const tokens = text.match(/<[^>]+>|[^<]+/g) ?? [];
  const lines: string[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] as string;
    const isTag = tok.startsWith("<");
    const name = /^<\/?([A-Za-z][\w:-]*)/.exec(tok)?.[1]?.toLowerCase() ?? "";
    const closing = tok.startsWith("</");
    const selfContained =
      !isTag ||
      tok.endsWith("/>") ||
      tok.startsWith("<!") ||
      tok.startsWith("<?") ||
      VOID_TAGS.has(name);
    if (closing) depth = Math.max(0, depth - 1);
    const next = tokens[i + 1];
    const after = tokens[i + 2];
    // <b>text</b> collapses to one line.
    if (
      isTag &&
      !closing &&
      !selfContained &&
      next &&
      !next.startsWith("<") &&
      after?.startsWith("</")
    ) {
      if (next.trim()) {
        lines.push("  ".repeat(depth) + tok + next.trim() + after);
        i += 2;
        continue;
      }
    }
    if (!isTag && !tok.trim()) continue;
    lines.push("  ".repeat(depth) + (isTag ? tok : tok.trim()));
    if (isTag && !closing && !selfContained) depth++;
  }
  return lines.join("\n");
}

/** Best-effort formatter; any input it cannot improve comes back unchanged. */
export function prettyPrint(text: string, mimeType: string | undefined): string {
  const mime = (mimeType ?? "").toLowerCase();
  if (isJson(mime, text)) return prettyJson(text);
  if (/xml|html/.test(mime)) return prettyMarkup(text);
  return text;
}
