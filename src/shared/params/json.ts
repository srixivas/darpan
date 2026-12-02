import { PLACEHOLDER } from "../http/placeholder";
import { getHeader } from "../http/raw";
import { parseHeaderParams, sliceRawHttp, spliceRawBody, spliceRawHeaders } from "./http-slice";
import {
  cleanupDeletedArraySlots,
  coerceJsonValue,
  DELETED_SLOT,
  defineOwnProp,
  detectJsonFormat,
  parseJsonPath,
  renameObjectKeyInPlace,
  reorderArrayIndices,
  reorderObjectKeys,
  sameParentPath,
  serializeFormattedJson,
  setAtJsonPath,
} from "./json-edit";
import {
  flattenJson,
  MAX_JSON_COUNT_SCAN,
  MAX_JSON_DEPTH,
  scalarToRowInfo,
  type LeafEntry,
} from "./json-flatten";
import { scanJsonLeafSpans } from "./json-spans";
import { detectBadges } from "./markers";
import type {
  ParamAdapter,
  ParamApplyOptions,
  ParamApplyResult,
  ParamEditOp,
  ParamParseInput,
  ParamParseResult,
  ParamRow,
} from "./types";
import { DEFAULT_MAX_PARAMS } from "./urlencoded";

const BODY_TRUNCATED_SUFFIX = /(?:\r\n|\n)\[body truncated\]$/;

function isJsonContentType(mediaType: string): boolean {
  return (
    mediaType === "application/json" || mediaType === "text/json" || mediaType.endsWith("+json")
  );
}

function tryParseJsonBody(
  body: string,
  mediaType: string,
): { active: boolean; value?: unknown; error?: string; bodyTruncated?: boolean } {
  const trimmed = body.trimStart();
  if (trimmed === "" || PLACEHOLDER.test(body)) return { active: false };

  const explicitJson = isJsonContentType(mediaType);
  const truncMatch = BODY_TRUNCATED_SUFFIX.exec(body);
  if (truncMatch) {
    if (
      !explicitJson &&
      (mediaType !== "" || (!trimmed.startsWith("{") && !trimmed.startsWith("[")))
    ) {
      return { active: false };
    }
    const prefix = body.slice(0, truncMatch.index);
    try {
      return { active: true, value: JSON.parse(prefix), bodyTruncated: true };
    } catch {
      return { active: true, bodyTruncated: true, error: "JSON body was truncated" };
    }
  }

  if (!explicitJson) {
    if (mediaType !== "" || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) {
      return { active: false };
    }
    try {
      return { active: true, value: JSON.parse(body) };
    } catch {
      return { active: false };
    }
  }

  try {
    return { active: true, value: JSON.parse(body) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid JSON";
    return { active: true, error: `Malformed JSON: ${msg}` };
  }
}

export const jsonAdapter: ParamAdapter = {
  id: "json",
  location: "json",
  label: "JSON",
  supportsResponse: true,

  parse(input: ParamParseInput): ParamParseResult {
    const ct = getHeader(input.headers, "Content-Type");
    const mediaType = parseHeaderParams(ct).mediaType;
    const parsed = tryParseJsonBody(input.body, mediaType);
    if (!parsed.active) return { rows: [], truncated: false, totalCount: 0, errors: [] };
    if (parsed.error !== undefined) {
      return { rows: [], truncated: Boolean(parsed.bodyTruncated), errors: [parsed.error] };
    }

    const maxDepth = input.maxDepth ?? MAX_JSON_DEPTH;
    const maxParams = input.maxParams ?? DEFAULT_MAX_PARAMS;
    const flat = flattenJson(parsed.value, maxDepth, maxParams);

    const spans =
      input.raw !== undefined && input.bodyOffset !== undefined && flat.leaves.length > 0
        ? scanJsonLeafSpans(input.body, input.bodyOffset, maxDepth, maxParams)
        : undefined;

    const rows: ParamRow[] = flat.leaves.map((leaf) => {
      const row: ParamRow = {
        id: leaf.id,
        location: "json",
        name: leaf.name,
        value: leaf.valueStr,
        type: leaf.type,
        badges: leaf.type === "string" ? detectBadges(leaf.valueStr) : [],
      };
      const span = spans?.get(leaf.name);
      if (span) row.span = span;
      return row;
    });

    const res: ParamParseResult = {
      rows,
      truncated: flat.truncated || Boolean(parsed.bodyTruncated),
      errors: [],
    };
    if (flat.totalCount !== undefined) res.totalCount = flat.totalCount;
    return res;
  },

  applyEdits(raw: string, ops: ParamEditOp[], opts?: ParamApplyOptions): ParamApplyResult {
    if (ops.length === 0) return { ok: true, raw, errors: [] };
    const sliceOpts = opts?.kind !== undefined ? { kind: opts.kind } : undefined;
    const sliced = sliceRawHttp(raw, sliceOpts);
    const ct = getHeader(sliced.headers, "Content-Type");
    const mediaType = parseHeaderParams(ct).mediaType;
    if (mediaType !== "" && !isJsonContentType(mediaType)) {
      return { ok: false, raw, errors: ["Body is not application/json"] };
    }
    if (PLACEHOLDER.test(sliced.body)) {
      return { ok: false, raw, errors: ["Cannot edit unavailable or binary placeholder body"] };
    }
    if (BODY_TRUNCATED_SUFFIX.test(sliced.body)) {
      return { ok: false, raw, errors: ["Cannot edit truncated JSON body"] };
    }

    const trimmed = sliced.body.trim();
    const format =
      trimmed === ""
        ? { indent: "  ", eol: "\r\n" as const, trailingNewline: "" }
        : detectJsonFormat(sliced.body);

    let root: unknown;
    if (trimmed === "") {
      if (!ops.every((o) => o.type === "add")) {
        return { ok: false, raw, errors: ["JSON body is empty"] };
      }
      const firstPath = ops[0]?.type === "add" ? parseJsonPath(ops[0].name) : null;
      root = firstPath && typeof firstPath[0] === "number" ? [] : {};
    } else {
      try {
        root = JSON.parse(sliced.body);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Invalid JSON";
        return { ok: false, raw, errors: [`Malformed JSON: ${msg}`] };
      }
    }

    const flat = flattenJson(root, MAX_JSON_DEPTH, MAX_JSON_COUNT_SCAN);
    const byId = new Map<string, LeafEntry>();
    for (const leaf of flat.leaves) byId.set(leaf.id, leaf);

    let hasArrayDelete = false;

    for (const op of ops) {
      if (op.type === "edit") {
        const leaf = byId.get(op.id);
        if (!leaf) return { ok: false, raw, errors: [`Parameter "${op.id}" not found`] };

        const currentVal = Array.isArray(leaf.parent)
          ? leaf.parent[leaf.key as number]
          : Object.getOwnPropertyDescriptor(leaf.parent, leaf.key as string)?.value;

        let nextVal = currentVal;
        if (op.value !== undefined) {
          const coerced = coerceJsonValue(
            op.value,
            op.valueType ?? leaf.type,
            op.valueType !== undefined,
          );
          if (!coerced.ok) return { ok: false, raw, errors: [coerced.error] };
          nextVal = coerced.value;
          const info = scalarToRowInfo(nextVal);
          leaf.valueStr = info.valueStr;
          leaf.type = info.type;
        } else if (op.valueType !== undefined) {
          const coerced = coerceJsonValue(leaf.valueStr, op.valueType, true);
          if (!coerced.ok) return { ok: false, raw, errors: [coerced.error] };
          nextVal = coerced.value;
          leaf.type = op.valueType;
        }

        if (op.name !== undefined && op.name !== leaf.name) {
          const newPath = parseJsonPath(op.name);
          if (!newPath) return { ok: false, raw, errors: [`Invalid JSON path "${op.name}"`] };
          const newLast = newPath[newPath.length - 1];
          if (
            !Array.isArray(leaf.parent) &&
            typeof leaf.key === "string" &&
            typeof newLast === "string" &&
            sameParentPath(leaf.path, newPath)
          ) {
            renameObjectKeyInPlace(leaf.parent, leaf.key, newLast, nextVal);
            leaf.key = newLast;
            leaf.path = newPath;
            leaf.name = op.name;
          } else {
            if (Array.isArray(leaf.parent)) {
              leaf.parent[leaf.key as number] = DELETED_SLOT;
              hasArrayDelete = true;
            } else {
              Reflect.deleteProperty(leaf.parent, leaf.key as string);
            }
            const setRes = setAtJsonPath(root, newPath, nextVal);
            if (!setRes.ok) return { ok: false, raw, errors: [setRes.error] };
            leaf.parent = setRes.parent;
            leaf.key = newLast ?? "";
            leaf.path = newPath;
            leaf.name = op.name;
          }
        } else if (Array.isArray(leaf.parent)) {
          leaf.parent[leaf.key as number] = nextVal;
        } else {
          defineOwnProp(leaf.parent, leaf.key as string, nextVal);
        }
      } else if (op.type === "add") {
        if (op.location !== "json") {
          return { ok: false, raw, errors: [`Unsupported location "${op.location}" for json`] };
        }
        const path = parseJsonPath(op.name);
        if (!path) return { ok: false, raw, errors: [`Invalid JSON path "${op.name}"`] };
        const coerced = coerceJsonValue(
          op.value,
          op.valueType ?? "string",
          op.valueType !== undefined,
        );
        if (!coerced.ok) return { ok: false, raw, errors: [coerced.error] };
        const setRes = setAtJsonPath(root, path, coerced.value);
        if (!setRes.ok) return { ok: false, raw, errors: [setRes.error] };
      } else if (op.type === "remove") {
        const leaf = byId.get(op.id);
        if (!leaf) return { ok: false, raw, errors: [`Parameter "${op.id}" not found`] };
        if (Array.isArray(leaf.parent)) {
          leaf.parent[leaf.key as number] = DELETED_SLOT;
          hasArrayDelete = true;
        } else {
          Reflect.deleteProperty(leaf.parent, leaf.key as string);
        }
        byId.delete(op.id);
      } else if (op.type === "reorder") {
        if (op.location !== "json") {
          return { ok: false, raw, errors: [`Unsupported location "${op.location}" for json`] };
        }
        const objGroups = new Map<Record<string, unknown>, string[]>();
        const arrGroups = new Map<unknown[], number[]>();
        for (const id of op.ids) {
          const leaf = byId.get(id);
          if (!leaf) return { ok: false, raw, errors: [`Parameter "${id}" not found`] };
          if (Array.isArray(leaf.parent) && typeof leaf.key === "number") {
            const list = arrGroups.get(leaf.parent) ?? [];
            if (!list.includes(leaf.key)) list.push(leaf.key);
            arrGroups.set(leaf.parent, list);
          } else if (!Array.isArray(leaf.parent) && typeof leaf.key === "string") {
            const list = objGroups.get(leaf.parent) ?? [];
            if (!list.includes(leaf.key)) list.push(leaf.key);
            objGroups.set(leaf.parent, list);
          }
        }
        for (const [obj, orderedKeys] of objGroups) reorderObjectKeys(obj, orderedKeys);
        for (const [arr, orderedIndices] of arrGroups) reorderArrayIndices(arr, orderedIndices);
      }
    }

    if (hasArrayDelete) cleanupDeletedArraySlots(root);
    const serialized = serializeFormattedJson(root, format);
    if (!serialized.ok) return { ok: false, raw, errors: [serialized.error] };
    let nextRaw = spliceRawBody(raw, serialized.text);
    if (mediaType === "") {
      nextRaw = spliceRawHeaders(nextRaw, (headers) => [
        ...headers,
        { name: "Content-Type", value: "application/json" },
      ]);
    }
    return { ok: true, raw: nextRaw, errors: [] };
  },
};

export { MAX_JSON_DEPTH };
