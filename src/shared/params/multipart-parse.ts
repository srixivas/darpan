import { findBlankLine, parseHeaderParams } from "./http-slice";
import { safePercentDecode } from "./percent-codec";

export type BoundaryMark = {
  lineStart: number;
  eolBeforeLen: number;
  afterLineStart: number;
  isClosing: boolean;
  lineEol: "\r\n" | "\n";
};

export type ParsedPart = {
  id: string;
  rawSlice: string;
  lineStart: number;
  contentEnd: number;
  bodyStartInSlice: number;
  bodyEndInSlice: number;
  partEol: "\r\n" | "\n";
  name: string;
  filename: string | undefined;
  partContentType: string | undefined;
  body: string;
  isFile: boolean;
  trailingEol: string;
  isCompactEmpty: boolean;
};

export type ParsedMultipart = {
  boundary: string;
  preamble: string;
  parts: ParsedPart[];
  closingAndEpilogue: string;
  errors: string[];
  truncated: boolean;
  totalCount: number;
};

function findBoundaryMarks(body: string, boundary: string): BoundaryMark[] {
  const dashBoundary = `--${boundary}`;
  const marks: BoundaryMark[] = [];
  let searchPos = 0;

  while (searchPos <= body.length) {
    const idx = body.indexOf(dashBoundary, searchPos);
    if (idx === -1) break;

    let eolBeforeLen = 0;
    if (idx > 0) {
      if (body[idx - 1] !== "\n") {
        searchPos = idx + 1;
        continue;
      }
      eolBeforeLen = idx >= 2 && body[idx - 2] === "\r" ? 2 : 1;
    }

    let after = idx + dashBoundary.length;
    const isClosing = body.startsWith("--", after);
    if (isClosing) after += 2;
    while (after < body.length && (body[after] === " " || body[after] === "\t")) after++;

    let afterLineStart = -1;
    let lineEol: "\r\n" | "\n" = "\r\n";
    if (body[after] === "\r" && body[after + 1] === "\n") {
      afterLineStart = after + 2;
      lineEol = "\r\n";
    } else if (body[after] === "\n") {
      afterLineStart = after + 1;
      lineEol = "\n";
    } else if (after === body.length) {
      afterLineStart = body.length;
    }

    if (afterLineStart === -1) {
      searchPos = idx + 1;
      continue;
    }

    marks.push({ lineStart: idx, eolBeforeLen, afterLineStart, isClosing, lineEol });
    if (isClosing) break;
    searchPos = afterLineStart;
  }

  return marks;
}

function splitPartHeaderAndBody(
  body: string,
  start: number,
  end: number,
  nextBoundaryLineStart: number | undefined,
): { headerText: string; bodyStart: number; isCompactEmpty: boolean } {
  if (start >= end) {
    if (nextBoundaryLineStart !== undefined && nextBoundaryLineStart > start) {
      const withEol = body.slice(start, nextBoundaryLineStart);
      const sepWithEol = findBlankLine(withEol);
      if (sepWithEol && sepWithEol.end === withEol.length) {
        return {
          headerText: withEol.slice(0, sepWithEol.start),
          bodyStart: end,
          isCompactEmpty: true,
        };
      }
    }
    return { headerText: "", bodyStart: end, isCompactEmpty: false };
  }
  if (body.startsWith("\r\n", start) && start + 2 <= end) {
    return { headerText: "", bodyStart: start + 2, isCompactEmpty: false };
  }
  if (body[start] === "\n" && start + 1 <= end) {
    return { headerText: "", bodyStart: start + 1, isCompactEmpty: false };
  }
  const slice = body.slice(start, end);
  const sep = findBlankLine(slice);
  if (sep) {
    return {
      headerText: slice.slice(0, sep.start),
      bodyStart: start + sep.end,
      isCompactEmpty: false,
    };
  }
  if (nextBoundaryLineStart !== undefined) {
    const withEol = body.slice(start, nextBoundaryLineStart);
    const sepWithEol = findBlankLine(withEol);
    if (sepWithEol && sepWithEol.end === withEol.length) {
      return {
        headerText: withEol.slice(0, sepWithEol.start),
        bodyStart: end,
        isCompactEmpty: true,
      };
    }
  }
  return { headerText: "", bodyStart: start, isCompactEmpty: false };
}

function parsePartHeaders(headerText: string): Map<string, string> {
  const map = new Map<string, string>();
  if (headerText === "") return map;
  let pos = 0;
  while (pos <= headerText.length) {
    const nl = headerText.indexOf("\n", pos);
    const rawLine = nl === -1 ? headerText.slice(pos) : headerText.slice(pos, nl);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const colon = line.indexOf(":");
    if (colon > 0) {
      const key = line.slice(0, colon).trim().toLowerCase();
      if (!map.has(key)) map.set(key, line.slice(colon + 1).trim());
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return map;
}

function decodeRfc5987Filename(raw: string): string {
  const firstQuote = raw.indexOf("'");
  const secondQuote = firstQuote >= 0 ? raw.indexOf("'", firstQuote + 1) : -1;
  const encoded = secondQuote >= 0 ? raw.slice(secondQuote + 1) : raw;
  return safePercentDecode(encoded, false);
}

export function parseMultipartBody(
  body: string,
  boundary: string,
  maxParams: number,
): ParsedMultipart {
  const marks = findBoundaryMarks(body, boundary);
  if (marks.length === 0) {
    return {
      boundary,
      preamble: body,
      parts: [],
      closingAndEpilogue: "",
      errors: body.trim() === "" ? [] : ["Multipart boundary not found in body"],
      truncated: false,
      totalCount: 0,
    };
  }

  const first = marks[0];
  const preamble = first ? body.slice(0, first.lineStart) : "";
  const parts: ParsedPart[] = [];
  const errors: string[] = [];
  let closingAndEpilogue = "";
  let truncated = false;
  let totalCount = 0;

  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i];
    if (!mark) continue;
    if (mark.isClosing) {
      closingAndEpilogue = body.slice(mark.lineStart);
      break;
    }

    const next = marks[i + 1];
    const sliceEnd = next ? next.lineStart : body.length;
    const contentEnd = next ? next.lineStart - next.eolBeforeLen : body.length;

    if (parts.length >= maxParams) {
      truncated = true;
      totalCount++;
      continue;
    }

    const { headerText, bodyStart, isCompactEmpty } = splitPartHeaderAndBody(
      body,
      mark.afterLineStart,
      contentEnd,
      next?.lineStart,
    );
    const headers = parsePartHeaders(headerText);
    const disp = parseHeaderParams(headers.get("content-disposition"));
    const name = disp.params.get("name") ?? "";
    let filename = disp.params.get("filename");
    if (filename === undefined) {
      const extFilename = disp.params.get("filename*");
      if (extFilename !== undefined) filename = decodeRfc5987Filename(extFilename);
    }

    const partContentType = headers.get("content-type");
    const partBody = body.slice(bodyStart, contentEnd);
    const rawSlice = body.slice(mark.lineStart, sliceEnd);
    parts.push({
      id: `multipart:${totalCount}`,
      rawSlice,
      lineStart: mark.lineStart,
      contentEnd,
      bodyStartInSlice: isCompactEmpty ? rawSlice.length : bodyStart - mark.lineStart,
      bodyEndInSlice: isCompactEmpty ? rawSlice.length : contentEnd - mark.lineStart,
      partEol: mark.lineEol,
      name,
      filename,
      partContentType,
      body: partBody,
      isFile: filename !== undefined,
      trailingEol: isCompactEmpty ? "" : body.slice(contentEnd, sliceEnd),
      isCompactEmpty,
    });
    totalCount++;
  }

  const last = marks[marks.length - 1];
  if (last && !last.isClosing) {
    errors.push("Missing closing multipart boundary");
  }

  return { boundary, preamble, parts, closingAndEpilogue, errors, truncated, totalCount };
}
