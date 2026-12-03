import { findBlankLine, sliceRawHttp } from "../params/http-slice";
import { parseHttpParams } from "../params/index";
import { parseCookieHeader, parseSetCookieHeader } from "./cookie";
import { decodeJwt, isJwtShape } from "./jwt";
import { maskSecret } from "./mask";
import {
  classifyHeaderCredential,
  classifyParamCredential,
  DEFAULT_CREDENTIAL_RULES,
  isHeaderExcluded,
  isParamExcluded,
} from "./rules";
import type {
  CredentialKind,
  CredentialMatch,
  CredentialRules,
  CredentialSource,
  CredentialSpan,
} from "./types";

const DEFAULT_MAX_MATCHES = 200;
const MAX_SCAN_PARAMS = 500;

type HeaderLineSpan = {
  name: string;
  lowerName: string;
  value: string;
  valueStart: number;
  valueEnd: number;
};

function isSpaceOrTab(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

/** Extracts header names, values, and exact raw UTF-16 value offsets from the HTTP head. */
function scanHeaderSpans(raw: string, headEnd: number): HeaderLineSpan[] {
  const firstNl = raw.indexOf("\n");
  if (firstNl === -1 || firstNl >= headEnd) return [];

  const spans: HeaderLineSpan[] = [];
  let pos = firstNl + 1;

  while (pos < headEnd) {
    const nl = raw.indexOf("\n", pos);
    const lineEnd = nl === -1 || nl >= headEnd ? headEnd : nl;
    const contentEnd = lineEnd > pos && raw[lineEnd - 1] === "\r" ? lineEnd - 1 : lineEnd;

    if (contentEnd > pos && !isSpaceOrTab(raw[pos])) {
      let colon = -1;
      for (let i = pos; i < contentEnd; i++) {
        if (raw[i] === ":") {
          colon = i;
          break;
        }
      }
      if (colon > pos) {
        const name = raw.slice(pos, colon).trim();
        if (name !== "") {
          let valStart = colon + 1;
          let valEnd = contentEnd;
          while (valStart < valEnd && isSpaceOrTab(raw[valStart])) valStart++;
          while (valEnd > valStart && isSpaceOrTab(raw[valEnd - 1])) valEnd--;
          spans.push({
            name,
            lowerName: name.toLowerCase(),
            value: raw.slice(valStart, valEnd),
            valueStart: valStart,
            valueEnd: valEnd,
          });
        }
      }
    }

    if (nl === -1 || nl >= headEnd) break;
    pos = nl + 1;
  }

  return spans;
}

function toParamSource(location: string): CredentialSource | null {
  if (
    location === "query" ||
    location === "form" ||
    location === "json" ||
    location === "multipart"
  ) {
    return location;
  }
  return null;
}

function findFirstSpaceOrTab(value: string): number {
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === " " || ch === "\t") return i;
  }
  return -1;
}

function stripBearerPrefix(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 7 && trimmed.slice(0, 6).toLowerCase() === "bearer") {
    const ch = trimmed[6];
    if (ch === " " || ch === "\t") {
      return trimmed.slice(7).trim();
    }
  }
  return trimmed;
}

function extractJsonLeafName(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "]") {
    const open = path.lastIndexOf("[", end - 1);
    if (open === -1) break;
    const inside = path.slice(open + 1, end - 1);
    if (!/^\d+$/.test(inside)) break;
    end = open;
  }
  const trimmed = path.slice(0, end);
  const dot = trimmed.lastIndexOf(".");
  return dot === -1 ? trimmed : trimmed.slice(dot + 1);
}

function classifyAuthorizationValue(
  headerValue: string,
  nowMs?: number,
): {
  kind: CredentialKind;
  jwtResult: ReturnType<typeof decodeJwt>;
} {
  const trimmed = headerValue.trim();
  const sepIdx = findFirstSpaceOrTab(trimmed);
  const scheme = sepIdx > 0 ? trimmed.slice(0, sepIdx).toLowerCase() : "";
  const token = sepIdx > 0 ? trimmed.slice(sepIdx + 1).trim() : trimmed;

  if (scheme === "basic") {
    return { kind: "basic", jwtResult: null };
  }
  if (scheme === "digest") {
    return { kind: "digest", jwtResult: null };
  }

  const jwtResult = isJwtShape(token) ? decodeJwt(token, nowMs) : null;
  if (jwtResult !== null) {
    return { kind: "jwt", jwtResult };
  }
  if (scheme !== "" && scheme !== "bearer") {
    return { kind: "token", jwtResult: null };
  }
  return { kind: "bearer", jwtResult: null };
}

type MatchDraft = Omit<CredentialMatch, "id">;

function collectHeaderMatches(
  header: HeaderLineSpan,
  direction: "request" | "response",
  rules: CredentialRules,
  nowMs: number | undefined,
  remainingMatches: number,
  emit: (draft: MatchDraft) => boolean,
): boolean {
  if (header.lowerName === "cookie") {
    if (isHeaderExcluded("cookie", rules)) return true;
    const cookies = parseCookieHeader(header.value, header.valueStart, remainingMatches);
    for (const c of cookies) {
      const jwtRes = isJwtShape(c.value) ? decodeJwt(c.value, nowMs) : null;
      const draft: MatchDraft = {
        name: c.name,
        value: c.value,
        maskedValue: maskSecret(c.value),
        kind: jwtRes ? "jwt" : "cookie",
        source: "cookie",
        direction,
        tooltip: jwtRes ? jwtRes.tooltip : `Cookie "${c.name}"`,
        details: jwtRes ? jwtRes.summary : "",
      };
      if (c.span !== undefined) draft.span = c.span;
      if (jwtRes) draft.jwt = jwtRes.decoded;
      if (!emit(draft)) return false;
    }
    return true;
  }

  if (header.lowerName === "set-cookie") {
    if (isHeaderExcluded("set-cookie", rules)) return true;
    const parsed = parseSetCookieHeader(header.value, header.valueStart);
    if (!parsed) return true;
    const jwtRes = isJwtShape(parsed.value) ? decodeJwt(parsed.value, nowMs) : null;
    const draft: MatchDraft = {
      name: parsed.name,
      value: parsed.value,
      maskedValue: maskSecret(parsed.value),
      kind: jwtRes ? "jwt" : "set-cookie",
      source: "set-cookie",
      direction,
      tooltip: jwtRes ? jwtRes.tooltip : `Set-Cookie "${parsed.name}"`,
      details: jwtRes
        ? [jwtRes.summary, parsed.details].filter(Boolean).join(" · ")
        : parsed.details,
      cookieAttrs: parsed.attrs,
    };
    if (parsed.span !== undefined) draft.span = parsed.span;
    if (jwtRes) draft.jwt = jwtRes.decoded;
    return emit(draft);
  }

  const headerSpan: CredentialSpan = { start: header.valueStart, end: header.valueEnd };
  if (header.lowerName === "authorization" || header.lowerName === "proxy-authorization") {
    if (isHeaderExcluded(header.lowerName, rules)) return true;
    if (header.value === "") return true;
    const { kind, jwtResult } = classifyAuthorizationValue(header.value, nowMs);
    const draft: MatchDraft = {
      name: header.name,
      value: header.value,
      maskedValue: maskSecret(header.value),
      kind,
      source: "header",
      direction,
      span: headerSpan,
      tooltip: jwtResult ? jwtResult.tooltip : `${header.name} header (${kind})`,
      details: jwtResult ? jwtResult.summary : "",
    };
    if (jwtResult) draft.jwt = jwtResult.decoded;
    return emit(draft);
  }

  if (isHeaderExcluded(header.lowerName, rules)) return true;
  if (header.value === "") return true;

  const classified = classifyHeaderCredential(header.lowerName, rules);
  const jwtCandidate = stripBearerPrefix(header.value);
  const jwtRes = isJwtShape(jwtCandidate) ? decodeJwt(jwtCandidate, nowMs) : null;
  if (classified === null && jwtRes === null) return true;

  const kind: CredentialKind = jwtRes ? "jwt" : (classified ?? "token");
  const draft: MatchDraft = {
    name: header.name,
    value: header.value,
    maskedValue: maskSecret(header.value),
    kind,
    source: "header",
    direction,
    span: headerSpan,
    tooltip: jwtRes ? jwtRes.tooltip : `${header.name} header (${kind})`,
    details: jwtRes ? jwtRes.summary : "",
  };
  if (jwtRes) draft.jwt = jwtRes.decoded;
  return emit(draft);
}

/** Detects credentials across HTTP headers, cookies, query, form, JSON, and multipart parameters. */
export function detectCredentials(
  raw: string,
  opts: {
    direction: "request" | "response";
    rules?: CredentialRules;
    nowMs?: number;
    maxMatches?: number;
  },
): CredentialMatch[] {
  if (raw === "") return [];

  const rules = opts.rules ?? DEFAULT_CREDENTIAL_RULES;
  const maxMatches = opts.maxMatches ?? DEFAULT_MAX_MATCHES;
  if (maxMatches <= 0) return [];

  const sliced = sliceRawHttp(raw, { kind: opts.direction, maxParams: MAX_SCAN_PARAMS });
  const blank = findBlankLine(raw);
  const headEnd = blank ? blank.start : raw.length;
  const headerSpans = scanHeaderSpans(raw, headEnd);

  const matches: CredentialMatch[] = [];
  const seen = new Set<string>();

  const emit = (draft: MatchDraft): boolean => {
    if (matches.length >= maxMatches) return false;
    const dedupeKey = `${draft.source}\0${draft.name}\0${draft.span?.start ?? -1}`;
    if (seen.has(dedupeKey)) return true;
    seen.add(dedupeKey);
    matches.push({ id: `cred-${matches.length}`, ...draft });
    return matches.length < maxMatches;
  };

  for (const header of headerSpans) {
    const remaining = maxMatches - matches.length;
    if (!collectHeaderMatches(header, opts.direction, rules, opts.nowMs, remaining, emit)) {
      return matches;
    }
  }

  const paramResult = parseHttpParams(sliced);

  for (const row of paramResult.rows) {
    const source = toParamSource(row.location);
    if (source === null) continue;
    if (source === "json" && (row.type === "boolean" || row.type === "null")) continue;

    const lowerPath = row.name.toLowerCase();
    const lowerLeaf = source === "json" ? extractJsonLeafName(lowerPath) : lowerPath;
    if (
      isParamExcluded(lowerPath, rules) ||
      (lowerLeaf !== lowerPath && isParamExcluded(lowerLeaf, rules))
    ) {
      continue;
    }

    const classified =
      classifyParamCredential(lowerPath, rules) ??
      (lowerLeaf !== lowerPath ? classifyParamCredential(lowerLeaf, rules) : null);
    const jwtCandidate = stripBearerPrefix(row.value);
    const jwtRes = isJwtShape(jwtCandidate) ? decodeJwt(jwtCandidate, opts.nowMs) : null;
    if (classified === null && jwtRes === null) continue;

    const kind: CredentialKind = jwtRes ? "jwt" : (classified ?? "token");
    const draft: MatchDraft = {
      name: row.name,
      value: row.value,
      maskedValue: maskSecret(row.value),
      kind,
      source,
      direction: opts.direction,
      tooltip: jwtRes ? jwtRes.tooltip : `${source} parameter "${row.name}" (${kind})`,
      details: jwtRes ? jwtRes.summary : "",
    };
    if (row.span !== undefined) draft.span = row.span;
    if (jwtRes) draft.jwt = jwtRes.decoded;

    if (!emit(draft)) break;
  }

  return matches;
}
