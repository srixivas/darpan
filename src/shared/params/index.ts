import { formAdapter } from "./form";
import { parseHeaderParams, rawSpanToLfSpan, sliceRawHttp, spliceRawHeaders } from "./http-slice";
import { jsonAdapter, MAX_JSON_DEPTH } from "./json";
import { MAX_JSON_ARRAY_INDEX, parseJsonPath } from "./json-path";
import { formatJsonPath } from "./json-spans";
import { detectBadges, hasDoubleEncoded, inferValueType, isJwt, isLikelyBase64 } from "./markers";
import { multipartAdapter } from "./multipart";
import { encodeUrlParam, safePercentDecode } from "./percent-codec";
import { queryAdapter } from "./query";
import type {
  ParamAdapter,
  ParamApplyOptions,
  ParamApplyResult,
  ParamEditOp,
  ParamHttpSource,
  ParamLocation,
  ParamMessageKind,
  ParamParseInput,
  ParamParseResult,
  ParamRow,
  ParamTabHint,
} from "./types";
import { DEFAULT_MAX_PARAMS } from "./urlencoded";

export const DEFAULT_PARAM_ADAPTERS: readonly ParamAdapter[] = [
  queryAdapter,
  formAdapter,
  jsonAdapter,
  multipartAdapter,
];

function normalizeSource(input: ParamHttpSource): ParamParseInput {
  if (typeof input === "string") return sliceRawHttp(input);
  if ("headers" in input && "body" in input) return input;
  const opts: { kind?: ParamMessageKind; maxParams?: number; maxDepth?: number } = {};
  if (input.kind !== undefined) opts.kind = input.kind;
  if (input.maxParams !== undefined) opts.maxParams = input.maxParams;
  if (input.maxDepth !== undefined) opts.maxDepth = input.maxDepth;
  return sliceRawHttp(input.raw, opts);
}

/** Parses parameters from a raw HTTP request/response or structured input using modular adapters. */
export function parseHttpParams(
  input: ParamHttpSource,
  adapters: readonly ParamAdapter[] = DEFAULT_PARAM_ADAPTERS,
): ParamParseResult {
  const parsedInput = normalizeSource(input);
  const globalCap = parsedInput.maxParams ?? DEFAULT_MAX_PARAMS;

  const rows: ParamRow[] = [];
  const errors: string[] = [];
  const extraTabs: ParamTabHint[] = [];
  let truncated = false;
  let totalCount = 0;
  let hasExactTotal = true;

  for (const adapter of adapters) {
    if (parsedInput.kind === "response" && !adapter.supportsResponse) continue;
    const res = adapter.parse(parsedInput);

    if (res.truncated) truncated = true;
    if (res.errors.length > 0) errors.push(...res.errors);
    if (res.extraTabs && res.extraTabs.length > 0) extraTabs.push(...res.extraTabs);

    if (res.totalCount !== undefined) {
      totalCount += res.totalCount;
    } else if (!res.truncated) {
      totalCount += res.rows.length;
    } else {
      hasExactTotal = false;
    }

    const remaining = globalCap - rows.length;
    if (remaining > 0) {
      if (res.rows.length <= remaining) {
        rows.push(...res.rows);
      } else {
        rows.push(...res.rows.slice(0, remaining));
        truncated = true;
      }
    } else if (res.rows.length > 0) {
      truncated = true;
    }
  }

  const out: ParamParseResult = { rows, truncated, errors };
  if (hasExactTotal) out.totalCount = totalCount;
  if (extraTabs.length > 0) out.extraTabs = extraTabs;
  return out;
}

function registerRoute(
  map: Map<string, ParamAdapter>,
  key: ParamLocation,
  adapter: ParamAdapter,
): void {
  if (!map.has(key)) map.set(key, adapter);
}

function findAdapterByLocation(
  adapters: readonly ParamAdapter[],
  kind: ParamMessageKind,
): Map<string, ParamAdapter> {
  const byLocation = new Map<string, ParamAdapter>();
  for (const adapter of adapters) {
    if (kind === "response" && !adapter.supportsResponse) continue;
    registerRoute(byLocation, adapter.location, adapter);
    registerRoute(byLocation, adapter.id, adapter);
    if (adapter.locations) {
      for (const extra of adapter.locations) registerRoute(byLocation, extra, adapter);
    }
  }
  return byLocation;
}

function extractIdPrefix(id: string): string {
  const colon = id.indexOf(":");
  return colon > 0 ? id.slice(0, colon) : id;
}

/**
 * Applies parameter edits, additions, removals, or reorders back to a raw HTTP message.
 * Routes ops by ID prefix / location in O(ops) without reparsing the entire body up front.
 */
export function applyHttpParamEdits(
  raw: string,
  ops: ParamEditOp[],
  adapters: readonly ParamAdapter[] = DEFAULT_PARAM_ADAPTERS,
  opts?: ParamApplyOptions,
): ParamApplyResult {
  if (ops.length === 0) return { ok: true, raw, errors: [] };

  const sliceOpts = opts?.kind !== undefined ? { kind: opts.kind } : undefined;
  const kind = sliceRawHttp(raw, sliceOpts).kind;
  const routeMap = findAdapterByLocation(adapters, kind);
  const opsByAdapter = new Map<ParamAdapter, ParamEditOp[]>();

  for (const op of ops) {
    const key = op.type === "edit" || op.type === "remove" ? extractIdPrefix(op.id) : op.location;
    const owner = routeMap.get(key);
    if (!owner) {
      const err =
        op.type === "edit" || op.type === "remove"
          ? `Parameter "${op.id}" not found`
          : `Unsupported parameter location "${op.location}" for ${kind}`;
      return { ok: false, raw, errors: [err] };
    }
    if (!owner.applyEdits) {
      return { ok: false, raw, errors: [`Adapter "${owner.id}" does not support editing`] };
    }
    const list = opsByAdapter.get(owner) ?? [];
    list.push(op);
    opsByAdapter.set(owner, list);
  }

  let nextRaw = raw;
  for (const [adapter, adapterOps] of opsByAdapter) {
    if (!adapter.applyEdits) continue;
    const res = adapter.applyEdits(nextRaw, adapterOps, opts);
    if (!res.ok) return { ok: false, raw, errors: res.errors };
    nextRaw = res.raw;
  }

  return { ok: true, raw: nextRaw, errors: [] };
}

export {
  DEFAULT_MAX_PARAMS,
  detectBadges,
  encodeUrlParam,
  formAdapter,
  formatJsonPath,
  hasDoubleEncoded,
  inferValueType,
  isJwt,
  isLikelyBase64,
  jsonAdapter,
  MAX_JSON_ARRAY_INDEX,
  MAX_JSON_DEPTH,
  multipartAdapter,
  parseHeaderParams,
  parseJsonPath,
  queryAdapter,
  rawSpanToLfSpan,
  safePercentDecode,
  sliceRawHttp,
  spliceRawHeaders,
};
export type * from "./types";
