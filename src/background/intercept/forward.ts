import type { Protocol } from "devtools-protocol";
import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import { buildContinue } from "./edit";
import { pausedId } from "./paused";
import { base64ByteLength } from "./response";
import type { ResponseFlags } from "./pause-handler";
import type { Outcome } from "./release";
import {
  buildResponseRelease,
  fulfilHeaders,
  fulfilTaken,
  type ResponseSend,
} from "./response-edit";
import { is3xx, phraseFor } from "./status";
import type { PausedItem } from "./types";

const UNSAFE_REQUEST_HEADERS = new Set(["host", "content-length"]);

function pluginContinueParams(item: PausedItem): Protocol.Fetch.ContinueRequestRequest | null {
  const t = item.pluginTransform;
  if (!t) return null;
  const params: Protocol.Fetch.ContinueRequestRequest = { requestId: item.fetchRequestId };
  if (t.url !== undefined) params.url = item.request.url;
  if (t.method !== undefined) params.method = item.request.method;
  if (t.headers !== undefined || t.bodyBase64 !== undefined) {
    params.headers = item.request.headers.filter(
      (h) => !UNSAFE_REQUEST_HEADERS.has(h.name.toLowerCase()),
    );
  }
  if (t.bodyBase64 !== undefined) params.postData = t.bodyBase64;
  return Object.keys(params).length > 1 ? params : null;
}

function pluginResponseCall(item: PausedItem): ResponseSend | null {
  const t = item.pluginTransform;
  if (!t || !item.response) return null;
  if (item.redirect && is3xx(item.response.status)) return null;
  const head = {
    requestId: item.fetchRequestId,
    responseCode: item.response.status,
    ...phraseFor(item.response.status, item.response.statusText),
  };
  if (t.bodyBase64 !== undefined) {
    return {
      method: "Fetch.fulfillRequest",
      params: {
        ...head,
        // A decoded body taken from a stream must not keep the Content-Encoding it came with.
        responseHeaders: item.streamTaken
          ? fulfilHeaders(item.response.headers, base64ByteLength(t.bodyBase64))
          : item.response.headers,
        body: t.bodyBase64,
      },
    };
  }
  if (t.headers !== undefined) {
    // A taken stream can't be continued: the transformed headers go out with the held body.
    const taken = fulfilTaken(item);
    if (taken) return { method: "Fetch.fulfillRequest", params: taken };
    return {
      method: "Fetch.continueResponse",
      params: {
        ...head,
        responseHeaders: item.response.headers,
      },
    };
  }
  return null;
}

type Release = (
  item: PausedItem,
  first: (() => Promise<unknown>) | null,
  warnings: string[],
) => Promise<Outcome>;

export const STREAM_DROPPED = "streaming response could not be held; dropped";

function sendResponse(cdp: Pick<Cdp, "send">, target: CdpTarget, call: ResponseSend) {
  // The arms are identical on purpose: each narrows `call` so the typed send accepts its params.
  switch (call.method) {
    case "Fetch.fulfillRequest":
      return cdp.send(target, call.method, call.params);
    case "Fetch.continueResponse":
      return cdp.send(target, call.method, call.params);
  }
}

export interface Forwarders {
  request(item: PausedItem, raw?: string, targetResponse?: boolean): Promise<Outcome>;
  response(item: PausedItem, raw?: string): Promise<Outcome>;
}

/** Forwarding per stage: builds the CDP call from an optional edit and hands it to `release`. */
export function createForwarders(ctx: {
  cdp: Pick<Cdp, "send">;
  collector: Pick<Collector, "markIntercept">;
  flags: ResponseFlags;
  /** Response interception is on: a held request must ask for its response explicitly (P3b Q2). */
  responsesOn(): boolean;
  release: Release;
}): Forwarders {
  const { cdp, collector, flags, release } = ctx;

  async function request(
    item: PausedItem,
    raw?: string,
    targetResponse?: boolean,
  ): Promise<Outcome> {
    const built = raw === undefined ? null : buildContinue(item, raw);
    if (built && !built.ok) return { ok: false, warnings: [], error: built.error };
    const pluginParams = pluginContinueParams(item);
    const params =
      built && built.edited
        ? { ...(pluginParams ?? {}), ...built.params }
        : (pluginParams ?? { requestId: item.fetchRequestId });
    const edited = Boolean(built?.edited || pluginParams !== null);
    const key = pausedId(item.target.sessionId, item.fetchRequestId);
    // Whether a response pauses is fixed when the request starts (P3b Q2), so a request held
    // before Responses was turned on needs interceptResponse; it never double-pauses (Q1).
    const interceptResponse = !!targetResponse || ctx.responsesOn() || flags.has(key);
    if (targetResponse) flags.add(key);
    const plain = Object.keys(params).length === 1 && !interceptResponse;
    const send = plain
      ? null
      : () =>
          cdp.send(item.target, "Fetch.continueRequest", {
            ...params,
            ...(interceptResponse && { interceptResponse: true }),
          });
    const out = await release(item, send, built?.warnings ?? []);
    if (!out.ok) flags.delete(key);
    if (out.ok && edited && item.networkId) {
      collector.markIntercept(item.networkId, { edited: true });
    }
    return out;
  }

  async function response(item: PausedItem, raw?: string): Promise<Outcome> {
    const terminate = !!item.mustTerminate;
    const built = raw === undefined ? null : buildResponseRelease(item, raw, { terminate });
    if (built && !built.ok) return { ok: false, warnings: [], error: built.error };
    const call = built?.edited ? built.send : pluginResponseCall(item);
    if (!call) {
      const out = await release(item, null, []);
      // Only a fail could end it (P3b Q7): say so rather than report a normal forward.
      return terminate && out.ok ? { ok: false, warnings: [], error: STREAM_DROPPED } : out;
    }
    // Marked before sending: the collector must already know when responseReceived arrives.
    if (item.networkId) collector.markIntercept(item.networkId, { responseEdited: true });
    const out = await release(
      item,
      () => sendResponse(cdp, item.target, call),
      built?.warnings ?? [],
    );
    // The edit did not go out (the fallback released the original), so History must not say so.
    if (!out.ok && item.networkId) {
      collector.markIntercept(item.networkId, { responseEdited: false });
    }
    return out;
  }

  return { request, response };
}
