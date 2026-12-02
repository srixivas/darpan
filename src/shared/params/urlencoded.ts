import { detectBadges, inferValueType } from "./markers";
import { encodeUrlParam, safePercentDecode } from "./percent-codec";
import type {
  ParamApplyResult,
  ParamEditOp,
  ParamEncoding,
  ParamLocation,
  ParamParseResult,
  ParamRow,
} from "./types";

export const DEFAULT_MAX_PARAMS = 1000;

type ParamToken = {
  kind: "param";
  id: string;
  raw: string;
  rawName: string;
  rawValue: string;
  hasEq: boolean;
  decodedName: string;
  decodedValue: string;
  start: number;
  end: number;
};

type EmptyToken = {
  kind: "empty";
  raw: "";
};

type Token = ParamToken | EmptyToken;

function tokenizeUrlEncoded(encoded: string, location: ParamLocation): Token[] {
  if (encoded === "") return [];
  const tokens: Token[] = [];
  let pos = 0;
  let paramIdx = 0;

  while (pos <= encoded.length) {
    const amp = encoded.indexOf("&", pos);
    const end = amp === -1 ? encoded.length : amp;
    const seg = encoded.slice(pos, end);

    if (seg === "") {
      tokens.push({ kind: "empty", raw: "" });
    } else {
      const eq = seg.indexOf("=");
      const hasEq = eq !== -1;
      const rawName = hasEq ? seg.slice(0, eq) : seg;
      const rawValue = hasEq ? seg.slice(eq + 1) : "";
      tokens.push({
        kind: "param",
        id: `${location}:${paramIdx++}`,
        raw: seg,
        rawName,
        rawValue,
        hasEq,
        decodedName: safePercentDecode(rawName, true),
        decodedValue: safePercentDecode(rawValue, true),
        start: pos,
        end,
      });
    }

    if (amp === -1) break;
    pos = amp + 1;
  }

  return tokens;
}

export function parseUrlEncoded(
  encoded: string,
  opts: {
    location: ParamLocation;
    baseOffset?: number;
    maxParams?: number;
  },
): ParamParseResult {
  if (encoded === "") {
    return { rows: [], truncated: false, totalCount: 0, errors: [] };
  }

  const maxParams = opts.maxParams ?? DEFAULT_MAX_PARAMS;
  const rows: ParamRow[] = [];
  let totalCount = 0;
  let truncated = false;

  let pos = 0;
  while (pos <= encoded.length) {
    const amp = encoded.indexOf("&", pos);
    const end = amp === -1 ? encoded.length : amp;

    if (end > pos) {
      if (rows.length < maxParams) {
        const seg = encoded.slice(pos, end);
        const eq = seg.indexOf("=");
        const rawName = eq === -1 ? seg : seg.slice(0, eq);
        const rawValue = eq === -1 ? "" : seg.slice(eq + 1);
        const decodedName = safePercentDecode(rawName, true);
        const decodedValue = safePercentDecode(rawValue, true);

        const row: ParamRow = {
          id: `${opts.location}:${totalCount}`,
          location: opts.location,
          name: decodedName,
          value: decodedValue,
          rawValue,
          type: inferValueType(decodedValue),
          badges: detectBadges(decodedValue),
        };
        if (opts.baseOffset !== undefined) {
          row.span = { start: opts.baseOffset + pos, end: opts.baseOffset + end };
        }
        rows.push(row);
      } else {
        truncated = true;
      }
      totalCount++;
    }

    if (amp === -1) break;
    pos = amp + 1;
  }

  return { rows, truncated, totalCount, errors: [] };
}

function applyEditOp(
  tokens: Token[],
  op: Extract<ParamEditOp, { type: "edit" }>,
  defaultEncoding: ParamEncoding,
): string | null {
  const token = tokens.find((t): t is ParamToken => t.kind === "param" && t.id === op.id);
  if (!token) return `Parameter "${op.id}" not found`;

  const enc = op.encoding ?? defaultEncoding;
  const nameChanged =
    op.name !== undefined && (op.name !== token.decodedName || op.encoding !== undefined);
  const nextRawName =
    nameChanged && op.name !== undefined ? encodeUrlParam(op.name, enc) : token.rawName;
  const nextDecodedName = op.name ?? token.decodedName;

  const valueChanged =
    op.value !== undefined && (op.value !== token.decodedValue || op.encoding !== undefined);
  let nextRawValue = token.rawValue;
  let nextDecodedValue = token.decodedValue;
  let nextHasEq = token.hasEq;

  if (valueChanged && op.value !== undefined) {
    nextRawValue = encodeUrlParam(op.value, enc);
    nextDecodedValue = op.value;
    if (op.value !== "") nextHasEq = true;
  } else if (op.encoding !== undefined) {
    nextRawValue = encodeUrlParam(token.decodedValue, op.encoding);
  }

  token.rawName = nextRawName;
  token.decodedName = nextDecodedName;
  token.rawValue = nextRawValue;
  token.decodedValue = nextDecodedValue;
  token.hasEq = nextHasEq;
  token.raw = nextHasEq ? `${nextRawName}=${nextRawValue}` : nextRawName;
  return null;
}

function applyRemoveOp(tokens: Token[], id: string): string | null {
  const idx = tokens.findIndex((t) => t.kind === "param" && t.id === id);
  if (idx === -1) return `Parameter "${id}" not found`;
  tokens.splice(idx, 1);

  if (!tokens.some((t) => t.kind === "param")) {
    tokens.length = 0;
    return null;
  }
  if (tokens[idx]?.kind === "empty") {
    tokens.splice(idx, 1);
  } else if (idx > 0 && tokens[idx - 1]?.kind === "empty" && (idx === tokens.length || idx === 1)) {
    tokens.splice(idx - 1, 1);
  }
  while (idx === 0 && tokens[0]?.kind === "empty") tokens.shift();
  while (idx >= tokens.length && tokens[tokens.length - 1]?.kind === "empty") tokens.pop();
  return null;
}

function applyReorderOp(tokens: Token[], ids: string[]): string | null {
  const byId = new Map<string, ParamToken>();
  for (const t of tokens) {
    if (t.kind === "param") byId.set(t.id, t);
  }

  const ordered: ParamToken[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const found = byId.get(id);
    if (!found) return `Parameter "${id}" not found`;
    if (!seen.has(id)) {
      ordered.push(found);
      seen.add(id);
    }
  }
  for (const t of tokens) {
    if (t.kind === "param" && !seen.has(t.id)) ordered.push(t);
  }

  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]?.kind === "param") {
      const replacement = ordered[cursor++];
      if (replacement) tokens[i] = replacement;
    }
  }
  return null;
}

export function applyUrlEncodedEdits(
  encoded: string,
  ops: ParamEditOp[],
  opts: {
    location: ParamLocation;
    defaultEncoding: ParamEncoding;
  },
): ParamApplyResult {
  const tokens = tokenizeUrlEncoded(encoded, opts.location);
  let addedSeq = 0;

  for (const op of ops) {
    if (op.type === "edit") {
      const err = applyEditOp(tokens, op, opts.defaultEncoding);
      if (err) return { ok: false, raw: encoded, errors: [err] };
    } else if (op.type === "add") {
      if (op.location !== opts.location) {
        return {
          ok: false,
          raw: encoded,
          errors: [`Unsupported location "${op.location}" for ${opts.location} adapter`],
        };
      }
      // Drop trailing empty slot(s) from e.g. `a=1&` so adding `b=2` produces `a=1&b=2`.
      while (tokens.length > 0 && tokens[tokens.length - 1]?.kind === "empty") {
        tokens.pop();
      }
      const enc = op.encoding ?? opts.defaultEncoding;
      const rawName = encodeUrlParam(op.name, enc);
      const rawValue = encodeUrlParam(op.value, enc);
      tokens.push({
        kind: "param",
        id: `${opts.location}:added:${addedSeq++}`,
        raw: `${rawName}=${rawValue}`,
        rawName,
        rawValue,
        hasEq: true,
        decodedName: op.name,
        decodedValue: op.value,
        start: -1,
        end: -1,
      });
    } else if (op.type === "remove") {
      const err = applyRemoveOp(tokens, op.id);
      if (err) return { ok: false, raw: encoded, errors: [err] };
    } else if (op.type === "reorder") {
      if (op.location !== opts.location) {
        return {
          ok: false,
          raw: encoded,
          errors: [`Unsupported location "${op.location}" for ${opts.location} adapter`],
        };
      }
      const err = applyReorderOp(tokens, op.ids);
      if (err) return { ok: false, raw: encoded, errors: [err] };
    }
  }

  return { ok: true, raw: tokens.map((t) => t.raw).join("&"), errors: [] };
}

export { encodeUrlParam, safePercentDecode };
