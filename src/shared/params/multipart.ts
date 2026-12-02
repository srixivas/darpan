import { utf8Encode } from "../http/bytes";
import { PLACEHOLDER } from "../http/placeholder";
import { getHeader } from "../http/raw";
import { detectLineEnding, parseHeaderParams, sliceRawHttp, spliceRawBody } from "./http-slice";
import { detectBadges, inferValueType } from "./markers";
import {
  buildAddedPartSlice,
  containsBoundaryLine,
  isValidBoundary,
  isValidFieldName,
  rebuildTextPart,
} from "./multipart-edit";
import { parseMultipartBody, type ParsedMultipart, type ParsedPart } from "./multipart-parse";
import type {
  ParamAdapter,
  ParamApplyOptions,
  ParamApplyResult,
  ParamEditOp,
  ParamFileMeta,
  ParamParseInput,
  ParamParseResult,
  ParamRow,
} from "./types";
import { DEFAULT_MAX_PARAMS } from "./urlencoded";

const MULTIPART_MEDIA_TYPE = "multipart/form-data";
const BODY_TRUNCATED_SUFFIX = /(?:\r\n|\n)\[body truncated\]$/;

function getMultipartBoundary(input: ParamParseInput): { isMultipart: boolean; boundary?: string } {
  const ct = getHeader(input.headers, "Content-Type");
  const parsed = parseHeaderParams(ct);
  if (parsed.mediaType !== MULTIPART_MEDIA_TYPE) return { isMultipart: false };
  const boundary = parsed.params.get("boundary");
  return boundary !== undefined ? { isMultipart: true, boundary } : { isMultipart: true };
}

export const multipartAdapter: ParamAdapter = {
  id: "multipart",
  location: "multipart",
  label: "Multipart",
  supportsResponse: false,

  parse(input: ParamParseInput): ParamParseResult {
    if (input.kind !== "request") {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }
    const ctInfo = getMultipartBoundary(input);
    if (!ctInfo.isMultipart) return { rows: [], truncated: false, totalCount: 0, errors: [] };
    if (!ctInfo.boundary) {
      return { rows: [], truncated: false, totalCount: 0, errors: ["Missing multipart boundary"] };
    }
    if (!isValidBoundary(ctInfo.boundary)) {
      return { rows: [], truncated: false, totalCount: 0, errors: ["Invalid multipart boundary"] };
    }
    if (input.body === "" || PLACEHOLDER.test(input.body)) {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }

    const maxParams = input.maxParams ?? DEFAULT_MAX_PARAMS;
    const parsed = parseMultipartBody(input.body, ctInfo.boundary, maxParams);
    const hasOffset = input.raw !== undefined && input.bodyOffset !== undefined;

    const rows: ParamRow[] = parsed.parts.map((part) => {
      if (part.isFile) {
        const fileMeta: ParamFileMeta = {
          bytes: utf8Encode(part.body).length,
        };
        if (part.filename !== undefined) fileMeta.filename = part.filename;
        if (part.partContentType !== undefined) fileMeta.contentType = part.partContentType;

        const row: ParamRow = {
          id: part.id,
          location: "multipart",
          name: part.name,
          value: "",
          type: "file",
          badges: [],
          readOnly: true,
          fileMeta,
        };
        if (hasOffset && input.bodyOffset !== undefined) {
          row.span = {
            start: input.bodyOffset + part.lineStart,
            end: input.bodyOffset + part.contentEnd,
          };
        }
        return row;
      }

      const row: ParamRow = {
        id: part.id,
        location: "multipart",
        name: part.name,
        value: part.body,
        type: inferValueType(part.body),
        badges: detectBadges(part.body),
      };
      if (hasOffset && input.bodyOffset !== undefined) {
        row.span = {
          start: input.bodyOffset + part.lineStart,
          end: input.bodyOffset + part.contentEnd,
        };
      }
      return row;
    });

    return {
      rows,
      truncated: parsed.truncated,
      totalCount: parsed.totalCount,
      errors: parsed.errors,
    };
  },

  applyEdits(raw: string, ops: ParamEditOp[], opts?: ParamApplyOptions): ParamApplyResult {
    if (ops.length === 0) return { ok: true, raw, errors: [] };
    const sliceOpts = opts?.kind !== undefined ? { kind: opts.kind } : undefined;
    const sliced = sliceRawHttp(raw, sliceOpts);
    if (sliced.kind !== "request") {
      return { ok: false, raw, errors: ["Multipart parameters are only supported on requests"] };
    }
    if (PLACEHOLDER.test(sliced.body)) {
      return { ok: false, raw, errors: ["Cannot edit unavailable or binary placeholder body"] };
    }
    if (BODY_TRUNCATED_SUFFIX.test(sliced.body)) {
      return { ok: false, raw, errors: ["Cannot edit truncated multipart body"] };
    }

    const ctInfo = getMultipartBoundary(sliced);
    if (!ctInfo.isMultipart || !ctInfo.boundary) {
      return { ok: false, raw, errors: ["Missing multipart/form-data boundary"] };
    }
    if (!isValidBoundary(ctInfo.boundary)) {
      return { ok: false, raw, errors: ["Invalid multipart boundary"] };
    }

    const boundary = ctInfo.boundary;
    const defaultEol = detectLineEnding(sliced.body || raw);
    let parsed: ParsedMultipart;

    if (sliced.body === "") {
      if (!ops.every((op) => op.type === "add")) {
        return { ok: false, raw, errors: ["Multipart body is empty"] };
      }
      parsed = {
        boundary,
        preamble: "",
        parts: [],
        closingAndEpilogue: `--${boundary}--${defaultEol}`,
        errors: [],
        truncated: false,
        totalCount: 0,
      };
    } else {
      parsed = parseMultipartBody(sliced.body, boundary, Number.MAX_SAFE_INTEGER);
      if (parsed.parts.length === 0 && parsed.errors.length > 0) {
        return { ok: false, raw, errors: parsed.errors };
      }
    }

    const parts: ParsedPart[] = [...parsed.parts];
    let addedSeq = 0;

    for (const op of ops) {
      if (op.type === "edit") {
        const part = parts.find((p) => p.id === op.id);
        if (!part) return { ok: false, raw, errors: [`Parameter "${op.id}" not found`] };
        if (part.isFile) {
          return { ok: false, raw, errors: [`Cannot edit read-only file part "${op.id}"`] };
        }
        if (op.name !== undefined && !isValidFieldName(op.name)) {
          return {
            ok: false,
            raw,
            errors: ["Invalid multipart field name: control characters or quotes are not allowed"],
          };
        }
        if (op.value !== undefined && containsBoundaryLine(op.value, boundary)) {
          return {
            ok: false,
            raw,
            errors: ["Multipart value cannot contain boundary delimiter"],
          };
        }
        const nextName = op.name ?? part.name;
        const nextBody = op.value ?? part.body;
        const rebuilt = rebuildTextPart(part, nextName, nextBody);
        if (!rebuilt.ok) return { ok: false, raw, errors: [rebuilt.error] };
        part.name = nextName;
        part.body = nextBody;
        part.rawSlice = rebuilt.slice;
        part.bodyStartInSlice = rebuilt.bodyStartInSlice;
        part.bodyEndInSlice = rebuilt.bodyEndInSlice;
        part.trailingEol = rebuilt.trailingEol;
        part.isCompactEmpty = rebuilt.isCompactEmpty;
      } else if (op.type === "add") {
        if (op.location !== "multipart") {
          return {
            ok: false,
            raw,
            errors: [`Unsupported location "${op.location}" for multipart`],
          };
        }
        if (!isValidFieldName(op.name)) {
          return {
            ok: false,
            raw,
            errors: ["Invalid multipart field name: control characters or quotes are not allowed"],
          };
        }
        if (containsBoundaryLine(op.value, boundary)) {
          return {
            ok: false,
            raw,
            errors: ["Multipart value cannot contain boundary delimiter"],
          };
        }
        const eol = parts[0]?.partEol ?? defaultEol;
        const slice = buildAddedPartSlice(boundary, eol, op.name, op.value);
        const headerEnd = slice.indexOf(`${eol}${eol}`) + eol.length * 2;
        parts.push({
          id: `multipart:added:${addedSeq++}`,
          rawSlice: slice,
          lineStart: -1,
          contentEnd: -1,
          bodyStartInSlice: headerEnd,
          bodyEndInSlice: slice.length - eol.length,
          partEol: eol,
          name: op.name,
          filename: undefined,
          partContentType: undefined,
          body: op.value,
          isFile: false,
          trailingEol: eol,
          isCompactEmpty: false,
        });
      } else if (op.type === "remove") {
        const idx = parts.findIndex((p) => p.id === op.id);
        if (idx === -1) return { ok: false, raw, errors: [`Parameter "${op.id}" not found`] };
        parts.splice(idx, 1);
      } else if (op.type === "reorder") {
        if (op.location !== "multipart") {
          return {
            ok: false,
            raw,
            errors: [`Unsupported location "${op.location}" for multipart`],
          };
        }
        const byId = new Map(parts.map((p) => [p.id, p]));
        const next: ParsedPart[] = [];
        const seen = new Set<string>();
        for (const id of op.ids) {
          const p = byId.get(id);
          if (!p) return { ok: false, raw, errors: [`Parameter "${id}" not found`] };
          if (!seen.has(id)) {
            next.push(p);
            seen.add(id);
          }
        }
        for (const p of parts) {
          if (!seen.has(p.id)) next.push(p);
        }
        parts.length = 0;
        for (const p of next) parts.push(p);
      }
    }

    for (const p of parts) {
      if (!p.rawSlice.endsWith("\n")) {
        p.rawSlice += p.partEol;
        p.trailingEol += p.partEol;
      }
    }

    const closing =
      parsed.closingAndEpilogue !== "" ? parsed.closingAndEpilogue : `--${boundary}--${defaultEol}`;
    const rebuiltBody = parsed.preamble + parts.map((p) => p.rawSlice).join("") + closing;
    return { ok: true, raw: spliceRawBody(raw, rebuiltBody), errors: [] };
  },
};
