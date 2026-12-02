import type { ParsedPart } from "./multipart-parse";

function hasControlOrNul(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

export function isValidBoundary(boundary: string): boolean {
  if (boundary.length === 0) return false;
  if (boundary.endsWith(" ") || boundary.endsWith("\t")) return false;
  return !hasControlOrNul(boundary);
}

export function isValidFieldName(name: string): boolean {
  if (hasControlOrNul(name)) return false;
  return !name.includes('"');
}

/** Checks whether `value` contains `--boundary` at the start of any line (smuggling guard). */
export function containsBoundaryLine(value: string, boundary: string): boolean {
  const dashBoundary = `--${boundary}`;
  let searchPos = 0;
  while (searchPos <= value.length) {
    const idx = value.indexOf(dashBoundary, searchPos);
    if (idx === -1) return false;
    if (idx > 0 && value[idx - 1] !== "\n" && value[idx - 1] !== "\r") {
      searchPos = idx + 1;
      continue;
    }
    let after = idx + dashBoundary.length;
    if (value.startsWith("--", after)) after += 2;
    while (after < value.length && (value[after] === " " || value[after] === "\t")) after++;
    if (after === value.length || value[after] === "\r" || value[after] === "\n") {
      return true;
    }
    searchPos = idx + 1;
  }
  return false;
}

function replaceDispositionName(
  headerSlice: string,
  newName: string,
): { ok: true; headerSlice: string } | { ok: false; error: string } {
  let lineStart = 0;
  while (lineStart <= headerSlice.length) {
    const nl = headerSlice.indexOf("\n", lineStart);
    let lineEnd = nl === -1 ? headerSlice.length : nl;
    if (lineEnd > lineStart && headerSlice[lineEnd - 1] === "\r") lineEnd--;

    const line = headerSlice.slice(lineStart, lineEnd);
    const colon = line.indexOf(":");
    if (colon > 0 && line.slice(0, colon).trim().toLowerCase() === "content-disposition") {
      let inQuotes = false;
      let escaped = false;
      let segStart = colon + 1;

      for (let i = colon + 1; i <= line.length; i++) {
        const ch = i < line.length ? line[i] : ";";
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === "\\" && inQuotes) {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inQuotes = !inQuotes;
          continue;
        }
        if (ch === ";" && !inQuotes) {
          const seg = line.slice(segStart, i);
          const eq = seg.indexOf("=");
          if (eq > 0 && seg.slice(0, eq).trim().toLowerCase() === "name") {
            const leadingWsLen = seg.length - seg.trimStart().length;
            const trailingWsLen = seg.length - seg.trimEnd().length;
            const absStart = lineStart + segStart + leadingWsLen;
            const absEnd = lineStart + i - trailingWsLen;
            return {
              ok: true,
              headerSlice:
                headerSlice.slice(0, absStart) + `name="${newName}"` + headerSlice.slice(absEnd),
            };
          }
          segStart = i + 1;
        }
      }
    }

    if (nl === -1) break;
    lineStart = nl + 1;
  }

  return { ok: false, error: "Multipart part is missing a Content-Disposition name parameter" };
}

export function rebuildTextPart(
  part: ParsedPart,
  nextName: string,
  nextBody: string,
):
  | {
      ok: true;
      slice: string;
      bodyStartInSlice: number;
      bodyEndInSlice: number;
      trailingEol: string;
      isCompactEmpty: boolean;
    }
  | { ok: false; error: string } {
  let prefix = part.rawSlice.slice(0, part.bodyStartInSlice);
  if (nextName !== part.name) {
    const renamed = replaceDispositionName(prefix, nextName);
    if (!renamed.ok) return renamed;
    prefix = renamed.headerSlice;
  }
  const trailingEol = part.isCompactEmpty
    ? nextBody === ""
      ? ""
      : part.partEol
    : part.trailingEol;
  const suffix = part.isCompactEmpty ? trailingEol : part.rawSlice.slice(part.bodyEndInSlice);
  const slice = prefix + nextBody + suffix;
  return {
    ok: true,
    slice,
    bodyStartInSlice: prefix.length,
    bodyEndInSlice: slice.length - trailingEol.length,
    trailingEol,
    isCompactEmpty: part.isCompactEmpty && nextBody === "",
  };
}

export function buildAddedPartSlice(
  boundary: string,
  eol: "\r\n" | "\n",
  name: string,
  value: string,
): string {
  return `--${boundary}${eol}Content-Disposition: form-data; name="${name}"${eol}${eol}${value}${eol}`;
}
