import { MAX_JSON_DEPTH } from "./json-flatten";
import { MAX_JSON_ARRAY_INDEX, parseJsonPath } from "./json-path";
import { formatJsonPath, type JsonPathSegment } from "./json-spans";
import type { ParamValueType } from "./types";

const DECIMAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
export const DELETED_SLOT = Symbol("deleted");

export type JsonFormat = {
  indent: string | undefined;
  eol: "\r\n" | "\n";
  trailingNewline: string;
};

export function detectJsonFormat(body: string): JsonFormat {
  const eol: "\r\n" | "\n" = body.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = body.endsWith("\r\n") ? "\r\n" : body.endsWith("\n") ? "\n" : "";

  const content = body.trimEnd();
  let indent: string | undefined;
  const open = content.search(/[{[]/);
  if (open >= 0) {
    const nl = content.indexOf("\n", open);
    if (nl >= 0) {
      let i = nl + 1;
      while (i < content.length && (content[i] === " " || content[i] === "\t")) i++;
      const ws = content.slice(nl + 1, i);
      if (ws.startsWith("\t")) indent = "\t";
      else if (ws.length > 0) indent = " ".repeat(Math.min(ws.length, 8));
      else indent = "  ";
    }
  }
  return { indent, eol, trailingNewline };
}

export function serializeFormattedJson(
  root: unknown,
  format: JsonFormat,
): { ok: true; text: string } | { ok: false; error: string } {
  try {
    let text = JSON.stringify(root, null, format.indent);
    if (format.eol === "\r\n" && format.indent !== undefined) {
      text = text.replace(/\n/g, "\r\n");
    }
    return { ok: true, text: text + format.trailingNewline };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to serialize JSON" };
  }
}

export function defineOwnProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

export function renameObjectKeyInPlace(
  obj: Record<string, unknown>,
  oldKey: string,
  newKey: string,
  value: unknown,
): void {
  const keys = Object.keys(obj);
  const snapshot: Array<[string, unknown]> = [];
  for (const k of keys) {
    if (k === oldKey) {
      snapshot.push([newKey, value]);
    } else if (k !== newKey) {
      snapshot.push([k, Object.getOwnPropertyDescriptor(obj, k)?.value]);
    }
  }
  for (const k of keys) Reflect.deleteProperty(obj, k);
  for (const [k, v] of snapshot) defineOwnProp(obj, k, v);
}

export function reorderObjectKeys(
  obj: Record<string, unknown>,
  orderedKeys: readonly string[],
): void {
  const existingKeys = Object.keys(obj);
  const seen = new Set(orderedKeys);
  const finalOrder = [...orderedKeys, ...existingKeys.filter((k) => !seen.has(k))];
  const vals = finalOrder.map((k) => [k, Object.getOwnPropertyDescriptor(obj, k)?.value] as const);
  for (const k of existingKeys) Reflect.deleteProperty(obj, k);
  for (const [k, v] of vals) defineOwnProp(obj, k, v);
}

export function reorderArrayIndices(arr: unknown[], orderedIndices: readonly number[]): void {
  const seen = new Set(orderedIndices);
  const reordered: unknown[] = [];
  for (const idx of orderedIndices) {
    if (idx >= 0 && idx < arr.length) reordered.push(arr[idx]);
  }
  for (let i = 0; i < arr.length; i++) {
    if (!seen.has(i)) reordered.push(arr[i]);
  }
  for (let i = 0; i < arr.length; i++) {
    arr[i] = reordered[i];
  }
}

export function coerceJsonValue(
  rawValue: string,
  desiredType: ParamValueType | undefined,
  explicitType: boolean,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const target = desiredType ?? "string";
  if (target === "file") {
    return { ok: false, error: "JSON parameters do not support file type" };
  }
  if (target === "string") return { ok: true, value: rawValue };
  if (target === "number") {
    if (DECIMAL_RE.test(rawValue)) {
      const n = Number(rawValue);
      if (Number.isFinite(n)) return { ok: true, value: n };
    }
    return explicitType
      ? { ok: false, error: `Invalid JSON number "${rawValue}"` }
      : { ok: true, value: rawValue };
  }
  if (target === "boolean") {
    if (rawValue === "true") return { ok: true, value: true };
    if (rawValue === "false") return { ok: true, value: false };
    return explicitType
      ? { ok: false, error: `Invalid JSON boolean "${rawValue}"` }
      : { ok: true, value: rawValue };
  }
  if (target === "null") {
    if (rawValue === "null") return { ok: true, value: null };
    if (explicitType) {
      return rawValue === ""
        ? { ok: true, value: null }
        : { ok: false, error: `Invalid JSON null value "${rawValue}"` };
    }
    return { ok: true, value: rawValue };
  }
  return { ok: true, value: rawValue };
}

export type SetPathResult =
  { ok: true; parent: Record<string, unknown> | unknown[] } | { ok: false; error: string };

export function setAtJsonPath(
  root: unknown,
  path: readonly JsonPathSegment[],
  value: unknown,
): SetPathResult {
  if (path.length === 0 || path.length > MAX_JSON_DEPTH) {
    return { ok: false, error: `JSON path exceeds depth limit (${MAX_JSON_DEPTH})` };
  }
  let cursor: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = path[i];
    const nextSeg = path[i + 1];
    if (seg === undefined || nextSeg === undefined) break;

    if (typeof seg === "number") {
      if (seg > MAX_JSON_ARRAY_INDEX) {
        return {
          ok: false,
          error: `JSON array index [${seg}] exceeds limit (${MAX_JSON_ARRAY_INDEX})`,
        };
      }
      if (!Array.isArray(cursor))
        return { ok: false, error: `Expected array before index [${seg}]` };
      while (cursor.length <= seg) cursor.push(null);
      let child = cursor[seg];
      if (child === null || typeof child !== "object") {
        child = typeof nextSeg === "number" ? [] : {};
        cursor[seg] = child;
      }
      cursor = child;
    } else {
      if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) {
        return { ok: false, error: `Expected object before property "${seg}"` };
      }
      const obj = cursor as Record<string, unknown>;
      let child = Object.hasOwn(obj, seg)
        ? Object.getOwnPropertyDescriptor(obj, seg)?.value
        : undefined;
      if (child === undefined) {
        child = typeof nextSeg === "number" ? [] : {};
        defineOwnProp(obj, seg, child);
      } else if (child === null || typeof child !== "object") {
        return { ok: false, error: `Cannot add nested path: "${seg}" is not an object` };
      }
      cursor = child;
    }
  }

  const last = path[path.length - 1];
  if (last === undefined) return { ok: false, error: "Invalid empty JSON path" };
  if (typeof last === "number") {
    if (last > MAX_JSON_ARRAY_INDEX) {
      return {
        ok: false,
        error: `JSON array index [${last}] exceeds limit (${MAX_JSON_ARRAY_INDEX})`,
      };
    }
    if (!Array.isArray(cursor)) return { ok: false, error: `Expected array for index [${last}]` };
    while (cursor.length <= last) cursor.push(null);
    cursor[last] = value;
    return { ok: true, parent: cursor };
  }
  if (cursor === null || typeof cursor !== "object" || Array.isArray(cursor)) {
    return { ok: false, error: `Expected object for property "${last}"` };
  }
  const obj = cursor as Record<string, unknown>;
  defineOwnProp(obj, last, value);
  return { ok: true, parent: obj };
}

export function sameParentPath(
  a: readonly JsonPathSegment[],
  b: readonly JsonPathSegment[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length - 1; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function cleanupDeletedArraySlots(root: unknown): void {
  const stack: unknown[] = [root];
  const seen = new Set<unknown>();
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== "object" || seen.has(cur)) continue;
    seen.add(cur);
    if (Array.isArray(cur)) {
      let write = 0;
      for (let read = 0; read < cur.length; read++) {
        const item = cur[read];
        if (item !== DELETED_SLOT) {
          cur[write++] = item;
          stack.push(item);
        }
      }
      cur.length = write;
    } else {
      const obj = cur as Record<string, unknown>;
      for (const k of Object.keys(obj)) {
        stack.push(Object.getOwnPropertyDescriptor(obj, k)?.value);
      }
    }
  }
}

export { formatJsonPath, MAX_JSON_ARRAY_INDEX, parseJsonPath };
