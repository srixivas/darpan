import { PLACEHOLDER } from "../http/placeholder";
import { getHeader } from "../http/raw";
import { parseHeaderParams, sliceRawHttp, spliceRawBody, spliceRawHeaders } from "./http-slice";
import type {
  ParamAdapter,
  ParamApplyOptions,
  ParamEditOp,
  ParamParseInput,
  ParamParseResult,
} from "./types";
import { applyUrlEncodedEdits, parseUrlEncoded } from "./urlencoded";

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";
const BODY_TRUNCATED_SUFFIX = /(?:\r\n|\n)\[body truncated\]$/;

function isFormContentType(input: ParamParseInput): boolean {
  const ct = getHeader(input.headers, "Content-Type");
  return parseHeaderParams(ct).mediaType === FORM_MEDIA_TYPE;
}

export const formAdapter: ParamAdapter = {
  id: "form",
  location: "form",
  label: "Form",
  supportsResponse: false,

  parse(input: ParamParseInput): ParamParseResult {
    if (input.kind !== "request" || !isFormContentType(input)) {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }
    if (input.body === "" || PLACEHOLDER.test(input.body)) {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }

    const opts: { location: "form"; baseOffset?: number; maxParams?: number } = {
      location: "form",
    };
    if (input.raw !== undefined && input.bodyOffset !== undefined) {
      opts.baseOffset = input.bodyOffset;
    }
    if (input.maxParams !== undefined) {
      opts.maxParams = input.maxParams;
    }
    return parseUrlEncoded(input.body, opts);
  },

  applyEdits(raw: string, ops: ParamEditOp[], opts?: ParamApplyOptions) {
    if (ops.length === 0) return { ok: true, raw, errors: [] };
    const sliceOpts = opts?.kind !== undefined ? { kind: opts.kind } : undefined;
    const parsed = sliceRawHttp(raw, sliceOpts);
    if (parsed.kind !== "request") {
      return { ok: false, raw, errors: ["Form parameters are only supported on requests"] };
    }
    if (PLACEHOLDER.test(parsed.body)) {
      return { ok: false, raw, errors: ["Cannot edit unavailable or binary placeholder body"] };
    }
    if (BODY_TRUNCATED_SUFFIX.test(parsed.body)) {
      return { ok: false, raw, errors: ["Cannot edit truncated form body"] };
    }

    const ct = getHeader(parsed.headers, "Content-Type");
    const hasFormCt = isFormContentType(parsed);
    const hasAddOnlyEmptyBody =
      ct === undefined && parsed.body === "" && ops.every((op) => op.type === "add");
    if (!hasFormCt && !hasAddOnlyEmptyBody) {
      return { ok: false, raw, errors: ["Body is not application/x-www-form-urlencoded"] };
    }

    const edited = applyUrlEncodedEdits(parsed.body, ops, {
      location: "form",
      defaultEncoding: "form",
    });
    if (!edited.ok) return { ok: false, raw, errors: edited.errors };

    let nextRaw = spliceRawBody(raw, edited.raw);
    if (!hasFormCt) {
      nextRaw = spliceRawHeaders(nextRaw, (headers) => [
        ...headers,
        { name: "Content-Type", value: FORM_MEDIA_TYPE },
      ]);
    }
    return {
      ok: true,
      raw: nextRaw,
      errors: [],
    };
  },
};
