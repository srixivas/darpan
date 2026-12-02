import { sliceRawHttp } from "./http-slice";
import type {
  ParamAdapter,
  ParamApplyOptions,
  ParamEditOp,
  ParamParseInput,
  ParamParseResult,
} from "./types";
import { applyUrlEncodedEdits, parseUrlEncoded } from "./urlencoded";

type QuerySlice = {
  qStart: number;
  qEnd: number;
  hasQuestion: boolean;
  query: string;
};

function sliceQueryFromTarget(target: string): QuerySlice {
  const hashIdx = target.indexOf("#");
  const beforeHash = hashIdx === -1 ? target : target.slice(0, hashIdx);
  const qIdx = beforeHash.indexOf("?");
  if (qIdx === -1) {
    return {
      qStart: beforeHash.length,
      qEnd: beforeHash.length,
      hasQuestion: false,
      query: "",
    };
  }
  const qStart = qIdx + 1;
  return {
    qStart,
    qEnd: beforeHash.length,
    hasQuestion: true,
    query: beforeHash.slice(qStart),
  };
}

export const queryAdapter: ParamAdapter = {
  id: "query",
  location: "query",
  label: "Query",
  supportsResponse: false,

  parse(input: ParamParseInput): ParamParseResult {
    if (input.kind !== "request" || !input.target) {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }
    const sliced = sliceQueryFromTarget(input.target);
    if (!sliced.hasQuestion || sliced.query === "") {
      return { rows: [], truncated: false, totalCount: 0, errors: [] };
    }
    const opts: { location: "query"; baseOffset?: number; maxParams?: number } = {
      location: "query",
    };
    if (input.raw !== undefined && input.targetOffset !== undefined) {
      opts.baseOffset = input.targetOffset + sliced.qStart;
    }
    if (input.maxParams !== undefined) {
      opts.maxParams = input.maxParams;
    }
    return parseUrlEncoded(sliced.query, opts);
  },

  applyEdits(raw: string, ops: ParamEditOp[], opts?: ParamApplyOptions) {
    if (ops.length === 0) return { ok: true, raw, errors: [] };
    const sliceOpts = opts?.kind !== undefined ? { kind: opts.kind } : undefined;
    const parsed = sliceRawHttp(raw, sliceOpts);
    if (
      parsed.kind !== "request" ||
      parsed.target === undefined ||
      parsed.targetOffset === undefined
    ) {
      return { ok: false, raw, errors: ["Cannot edit query parameters: missing request target"] };
    }

    const sliced = sliceQueryFromTarget(parsed.target);
    const edited = applyUrlEncodedEdits(sliced.query, ops, {
      location: "query",
      defaultEncoding: "percent",
    });
    if (!edited.ok) return { ok: false, raw, errors: edited.errors };

    const absStart = sliced.hasQuestion
      ? parsed.targetOffset + sliced.qStart - 1
      : parsed.targetOffset + sliced.qStart;
    const absEnd = parsed.targetOffset + sliced.qEnd;
    const replacement = edited.raw === "" ? "" : `?${edited.raw}`;

    return {
      ok: true,
      raw: raw.slice(0, absStart) + replacement + raw.slice(absEnd),
      errors: [],
    };
  },
};
