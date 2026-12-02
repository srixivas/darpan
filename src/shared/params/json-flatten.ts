import { formatJsonPath, type JsonPathSegment } from "./json-spans";
import type { ParamValueType } from "./types";

export const MAX_JSON_DEPTH = 32;
export const MAX_JSON_COUNT_SCAN = 50_000;

export type LeafEntry = {
  id: string;
  path: JsonPathSegment[];
  name: string;
  valueStr: string;
  type: ParamValueType;
  parent: Record<string, unknown> | unknown[];
  key: string | number;
};

export type FlattenOutput = {
  leaves: LeafEntry[];
  truncated: boolean;
  totalCount: number | undefined;
};

type PathChain = {
  seg: JsonPathSegment;
  prev: PathChain | null;
};

function materializePath(chain: PathChain | null): JsonPathSegment[] {
  const reversed: JsonPathSegment[] = [];
  let cur = chain;
  while (cur !== null) {
    reversed.push(cur.seg);
    cur = cur.prev;
  }
  reversed.reverse();
  return reversed;
}

export function scalarToRowInfo(value: unknown): { valueStr: string; type: ParamValueType } {
  if (value === null) return { valueStr: "null", type: "null" };
  if (typeof value === "boolean") return { valueStr: String(value), type: "boolean" };
  if (typeof value === "number") return { valueStr: String(value), type: "number" };
  return { valueStr: typeof value === "string" ? value : String(value), type: "string" };
}

/** Iteratively flattens nested JSON values up to `maxDepth`, `maxParams`, and bounded stack size. */
export function flattenJson(root: unknown, maxDepth: number, maxParams: number): FlattenOutput {
  type StackNode = {
    value: unknown;
    chain: PathChain | null;
    depth: number;
    parent: Record<string, unknown> | unknown[] | null;
    key: string | number;
  };

  const leaves: LeafEntry[] = [];
  let truncated = false;
  let totalCount = 0;
  let countExact = true;

  const stack: StackNode[] = [{ value: root, chain: null, depth: 0, parent: null, key: "" }];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;

    if (node.value !== null && typeof node.value === "object") {
      const scanBudget = MAX_JSON_COUNT_SCAN - totalCount - stack.length;
      if (Array.isArray(node.value)) {
        if (node.value.length === 0) continue;
        if (node.depth >= maxDepth) {
          truncated = true;
          continue;
        }
        if (scanBudget <= 0) {
          truncated = true;
          countExact = false;
          break;
        }
        const limit = Math.min(node.value.length, scanBudget);
        if (limit < node.value.length) {
          truncated = true;
          countExact = false;
        }
        for (let i = limit - 1; i >= 0; i--) {
          stack.push({
            value: node.value[i],
            chain: { seg: i, prev: node.chain },
            depth: node.depth + 1,
            parent: node.value,
            key: i,
          });
        }
      } else {
        const obj = node.value as Record<string, unknown>;
        const keys = Object.keys(obj);
        if (keys.length === 0) continue;
        if (node.depth >= maxDepth) {
          truncated = true;
          continue;
        }
        if (scanBudget <= 0) {
          truncated = true;
          countExact = false;
          break;
        }
        const limit = Math.min(keys.length, scanBudget);
        if (limit < keys.length) {
          truncated = true;
          countExact = false;
        }
        for (let i = limit - 1; i >= 0; i--) {
          const k = keys[i];
          if (k === undefined) continue;
          stack.push({
            value: Object.getOwnPropertyDescriptor(obj, k)?.value,
            chain: { seg: k, prev: node.chain },
            depth: node.depth + 1,
            parent: obj,
            key: k,
          });
        }
      }
      continue;
    }

    if (node.chain === null || node.parent === null) continue;
    if (leaves.length < maxParams) {
      const path = materializePath(node.chain);
      const { valueStr, type } = scalarToRowInfo(node.value);
      leaves.push({
        id: `json:${totalCount}`,
        path,
        name: formatJsonPath(path),
        valueStr,
        type,
        parent: node.parent,
        key: node.key,
      });
    } else {
      truncated = true;
    }
    totalCount++;
    if (totalCount >= MAX_JSON_COUNT_SCAN) {
      countExact = false;
      break;
    }
  }

  return { leaves, truncated, totalCount: countExact ? totalCount : undefined };
}
