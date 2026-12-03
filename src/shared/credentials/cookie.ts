import type { CookieAttributes, CredentialSpan } from "./types";

const MAX_SET_COOKIE_ATTRS = 64;
const MAX_SET_COOKIE_ATTR_LEN = 512;

type SegmentRange = {
  start: number;
  end: number;
};

function isSpaceOrTab(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

function findSegmentEnd(text: string, start: number): { end: number; nextStart: number } {
  let eq = -1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === ";") {
      return { end: i, nextStart: i + 1 };
    }
    if (ch === "=" && eq === -1) {
      eq = i;
      let j = i + 1;
      while (j < text.length && isSpaceOrTab(text[j])) j++;
      if (j < text.length && text[j] === '"') {
        let q = j + 1;
        let closed = false;
        while (q < text.length) {
          if (text[q] === "\\") {
            q += 2;
            continue;
          }
          if (text[q] === '"') {
            closed = true;
            q++;
            break;
          }
          q++;
        }
        if (closed) {
          const semi = text.indexOf(";", q);
          return semi === -1
            ? { end: text.length, nextStart: text.length }
            : { end: semi, nextStart: semi + 1 };
        }
        const semi = text.indexOf(";", start);
        return semi === -1
          ? { end: text.length, nextStart: text.length }
          : { end: semi, nextStart: semi + 1 };
      }
    }
  }
  return { end: text.length, nextStart: text.length };
}

function parseNameValueRange(
  text: string,
  range: SegmentRange,
  valueStartOffset?: number,
): { name: string; value: string; span?: CredentialSpan } | null {
  let eq = -1;
  for (let i = range.start; i < range.end; i++) {
    if (text[i] === "=") {
      eq = i;
      break;
    }
  }
  if (eq <= range.start) return null;

  const name = text.slice(range.start, eq).trim();
  if (name === "") return null;

  let valStart = eq + 1;
  let valEnd = range.end;
  while (valStart < valEnd && isSpaceOrTab(text[valStart])) valStart++;
  while (valEnd > valStart && isSpaceOrTab(text[valEnd - 1])) valEnd--;

  if (valEnd - valStart >= 2 && text[valStart] === '"' && text[valEnd - 1] === '"') {
    valStart += 1;
    valEnd -= 1;
  }

  const value = text.slice(valStart, valEnd);
  if (valueStartOffset !== undefined) {
    return {
      name,
      value,
      span: {
        start: valueStartOffset + valStart,
        end: valueStartOffset + valEnd,
      },
    };
  }
  return { name, value };
}

/** Parses a `Cookie` header value into individual cookies with optional raw UTF-16 value spans. */
export function parseCookieHeader(
  headerValue: string,
  valueStartOffset?: number,
  maxCookies?: number,
): Array<{ name: string; value: string; span?: CredentialSpan }> {
  if (headerValue.trim() === "") return [];
  if (maxCookies !== undefined && maxCookies <= 0) return [];

  const cookies: Array<{ name: string; value: string; span?: CredentialSpan }> = [];
  let pos = 0;

  while (pos < headerValue.length) {
    const { end, nextStart } = findSegmentEnd(headerValue, pos);
    const parsed = parseNameValueRange(headerValue, { start: pos, end }, valueStartOffset);
    if (parsed !== null) {
      cookies.push(parsed);
      if (maxCookies !== undefined && cookies.length >= maxCookies) break;
    }
    pos = nextStart;
  }
  return cookies;
}

function formatCookieDetails(attrs: CookieAttributes): string {
  const parts: string[] = [];
  if (attrs.domain !== undefined) parts.push(`Domain=${attrs.domain}`);
  if (attrs.path !== undefined) parts.push(`Path=${attrs.path}`);
  if (attrs.expires !== undefined) parts.push(`Expires=${attrs.expires}`);
  if (attrs.maxAge !== undefined) parts.push(`Max-Age=${attrs.maxAge}`);
  if (attrs.httpOnly) parts.push("HttpOnly");
  if (attrs.secure) parts.push("Secure");
  if (attrs.sameSite !== undefined) parts.push(`SameSite=${attrs.sameSite}`);
  if (attrs.partitioned) parts.push("Partitioned");
  return parts.join("; ");
}

/** Parses a `Set-Cookie` header value into name, value, attributes, formatted details, and span. */
export function parseSetCookieHeader(
  headerValue: string,
  valueStartOffset?: number,
): {
  name: string;
  value: string;
  attrs: CookieAttributes;
  details: string;
  span?: CredentialSpan;
} | null {
  if (headerValue.trim() === "") return null;
  const first = findSegmentEnd(headerValue, 0);
  const base = parseNameValueRange(headerValue, { start: 0, end: first.end }, valueStartOffset);
  if (!base) return null;

  const attrs: CookieAttributes = {};
  let pos = first.nextStart;
  let attrCount = 0;

  while (pos < headerValue.length && attrCount < MAX_SET_COOKIE_ATTRS) {
    const segStart = pos;
    const { end, nextStart } = findSegmentEnd(headerValue, segStart);
    pos = nextStart;
    attrCount++;

    const seg = headerValue.slice(segStart, end).trim();
    if (seg === "") continue;

    const eq = seg.indexOf("=");
    if (eq === -1) {
      const flag = seg.toLowerCase();
      if (flag === "httponly") attrs.httpOnly = true;
      else if (flag === "secure") attrs.secure = true;
      else if (flag === "partitioned") attrs.partitioned = true;
      continue;
    }

    const attrName = seg.slice(0, eq).trim().toLowerCase();
    const rawAttrVal = seg.slice(eq + 1).trim();
    const attrVal =
      rawAttrVal.length > MAX_SET_COOKIE_ATTR_LEN
        ? rawAttrVal.slice(0, MAX_SET_COOKIE_ATTR_LEN)
        : rawAttrVal;
    if (attrName === "domain") attrs.domain = attrVal;
    else if (attrName === "path") attrs.path = attrVal;
    else if (attrName === "expires") attrs.expires = attrVal;
    else if (attrName === "max-age") attrs.maxAge = attrVal;
    else if (attrName === "samesite") attrs.sameSite = attrVal;
  }

  const out: {
    name: string;
    value: string;
    attrs: CookieAttributes;
    details: string;
    span?: CredentialSpan;
  } = {
    name: base.name,
    value: base.value,
    attrs,
    details: formatCookieDetails(attrs),
  };
  if (base.span !== undefined) {
    out.span = base.span;
  }
  return out;
}
