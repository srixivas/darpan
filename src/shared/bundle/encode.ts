import type { CredentialRules } from "../credentials";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import type { Body, Header } from "../http/types";
import { isLazyBodyReason, onDemandBody } from "../lazy-body";
import { createSecretMasker, redactExchange } from "../llm";
import { makeEnvelope } from "./envelope";
import {
  BUNDLE_FORMAT,
  BUNDLE_VERSION,
  type Bundle,
  type BundleBody,
  type BundleEntry,
  type BundleInput,
} from "./types";

/** Largest bundle written, in bytes of JSON. Bigger input is rejected, never cut. */
export const BUNDLE_BYTE_CAP = 5 * 1024 * 1024;
/** Most exchanges in one bundle. */
export const BUNDLE_ENTRY_CAP = 200;

export type EncodeOptions = {
  exportedAt?: Date;
  rules?: CredentialRules;
  byteCap?: number;
  entryCap?: number;
};

export type EncodeResult =
  { ok: true; bundle: Bundle; json: string } | { ok: false; error: string };

/**
 * Turns exchanges into a redacted bundle. Pure; the input is only read. Redaction is the shared
 * fail-closed step also used by Copy for LLM, and there is no way to switch it off.
 */
export function encodeBundle(
  inputs: readonly BundleInput[],
  opts: EncodeOptions = {},
): EncodeResult {
  const entryCap = opts.entryCap ?? BUNDLE_ENTRY_CAP;
  const byteCap = opts.byteCap ?? BUNDLE_BYTE_CAP;
  // Fail closed: only an entry known to be from a normal tab is exported.
  const kept = inputs.filter((e) => e.incognito === false).map(withDecodableBodies);
  const excluded = inputs.length - kept.length;
  if (kept.length === 0) {
    return {
      ok: false,
      error:
        excluded > 0
          ? "Incognito captures, and captures whose tab is unknown, are never exported, so there is nothing to export."
          : "Nothing to export: no entries were selected.",
    };
  }
  if (kept.length > entryCap) {
    return {
      ok: false,
      error: `Too many entries: ${kept.length} (limit ${entryCap}). Narrow the filter.`,
    };
  }

  const masker = createSecretMasker();
  const scrub = masker.scrub;
  // Redact everything first so a value seen in a later exchange is also hidden in an earlier one.
  const prepared = kept.map((ex) => ({ src: ex, ...redactExchange(ex, masker.mask, opts.rules) }));

  let bodiesOmitted = 0;
  let bodiesNotLoaded = 0;
  let headersOmitted = 0;
  const encodeBody = (
    original: Body | undefined,
    redacted: Body | undefined,
  ): BundleBody | undefined => {
    // The label comes from the captured body: redaction swaps binary bytes for a text placeholder.
    const out = bodyOf(original, redacted, scrub);
    if (out && "omitted" in out) {
      bodiesOmitted++;
      if (out.omitted === "unavailable" && isLoadable(original?.unavailable)) bodiesNotLoaded++;
    }
    return out;
  };
  const cleanHeaders = (headers: readonly Header[]): Header[] =>
    headers.map((h) => ({ name: h.name, value: scrub(h.value) }));

  const entries: BundleEntry[] = prepared.map((p, i) => {
    const { exchange, droppedHeaders } = p;
    headersOmitted += droppedHeaders.request + droppedHeaders.response;
    const { request, response } = exchange;
    const reqBody = encodeBody(p.src.request.body, request.body);
    const entry: BundleEntry = {
      index: i + 1,
      ...(p.src.startedAt === undefined ? {} : { startedAt: p.src.startedAt }),
      ...(exchange.durationMs === undefined ? {} : { durationMs: exchange.durationMs }),
      request: {
        method: request.method,
        url: scrub(request.url),
        httpVersion: request.httpVersion,
        headers: cleanHeaders(request.headers),
        ...(reqBody ? { body: reqBody } : {}),
      },
    };
    if (response) {
      const resBody = encodeBody(p.src.response?.body, response.body);
      entry.response = {
        status: response.status,
        statusText: scrub(response.statusText),
        httpVersion: response.httpVersion,
        headers: cleanHeaders(response.headers),
        ...(resBody ? { body: resBody } : {}),
      };
    }
    if (exchange.error !== undefined) entry.error = scrub(exchange.error);
    return entry;
  });

  const bundle: Bundle = {
    ...makeEnvelope(BUNDLE_FORMAT, BUNDLE_VERSION, opts.exportedAt ?? new Date()),
    redacted: true,
    summary: {
      entries: entries.length,
      bodiesOmitted,
      headersOmitted,
      bodiesNotLoaded,
      excludedIncognitoOrUnknown: excluded,
      secretsRedacted: masker.count(),
    },
    entries,
  };
  const json = JSON.stringify(bundle, null, 2);
  const size = utf8Encode(json).length;
  if (size > byteCap) {
    return {
      ok: false,
      error: `Bundle is too large: ${size} bytes (limit ${byteCap}). Narrow the filter.`,
    };
  }
  return { ok: true, bundle, json };
}

/** Text becomes base64 of its scrubbed UTF-8; anything unverifiable is labelled, never inlined. */
function bodyOf(
  original: Body | undefined,
  redacted: Body | undefined,
  scrub: (t: string) => string,
): BundleBody | undefined {
  const body = original;
  if (!body || !redacted) return undefined;
  if (body.unavailable !== undefined)
    return { omitted: "unavailable", reason: scrub(body.unavailable) };
  if (body.truncated) return { omitted: "truncated" };
  if (body.base64 === "") return undefined;
  const bytes = base64ToBytes(body.base64);
  if (bytes.includes(0) || utf8Decode(bytes) === null) {
    return { omitted: "binary", bytes: bytes.length };
  }
  const text = utf8Decode(base64ToBytes(redacted.base64));
  if (text === null) return { omitted: "binary" };
  const data = utf8Encode(scrub(text));
  return { encoding: "base64", data: bytesToBase64(data), bytes: data.length };
}

const isLoadable = (reason: string | undefined): boolean =>
  isLazyBodyReason(reason) || onDemandBody(reason) !== undefined;

const decodable = (body: Body | undefined): Body | undefined => {
  if (!body || body.base64 === "") return body;
  try {
    base64ToBytes(body.base64);
    return body;
  } catch {
    return { base64: "", unavailable: "body is not valid base64" };
  }
};

/** Redaction decodes every body, so one that cannot be decoded is replaced by a label first. */
function withDecodableBodies(ex: BundleInput): BundleInput {
  const out: BundleInput = { ...ex, request: { ...ex.request } };
  const req = decodable(ex.request.body);
  if (req) out.request.body = req;
  if (ex.response) {
    out.response = { ...ex.response };
    const res = decodable(ex.response.body);
    if (res) out.response.body = res;
  }
  return out;
}
