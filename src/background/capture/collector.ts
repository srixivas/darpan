import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";
import type { Cdp, CdpTarget } from "../session/cdp";
import { fetchRequestBody, fetchResponseBody } from "./bodies";
import {
  inlineRequestBody,
  isPreflight,
  requestFromCdp,
  responseFromCdp,
  wireHeaders,
} from "./convert";
import { createRing } from "./ring";
import type { HistoryEntry } from "./types";

const DEFAULT_CAPACITY = 5000;
const DEFAULT_MAX_BODY = 10 * 1024 * 1024;

type Events = ProtocolMapping.Events;
type Extra = { headers: Record<string, string>; statusCode: number };

// ExtraInfo travels on a separate pipe, so for each hop it may arrive before or after its main
// event. `queue` holds ExtraInfo that came first; `awaiting` holds entry ids whose main event
// came first. Hops of one requestId (redirects) are matched in order.
type Hop = { awaiting: number[]; queue: Extra[] };

type Slot = {
  id?: number; // latest entry for this requestId
  target: CdpTarget;
  startTs: number;
  done: boolean;
  req: Hop;
  resp: Hop;
};

export type CollectorDeps = {
  cdp: Cdp;
  contextTypeOf(sessionId?: string): HistoryEntry["contextType"];
  capacity?: number;
  maxBodyBytes?: number;
};

const hop = (): Hop => ({ awaiting: [], queue: [] });
const bodyless = (e: HistoryEntry): boolean =>
  e.request.method === "HEAD" || e.response?.status === 204 || e.response?.status === 304;

export function createCollector(deps: CollectorDeps) {
  const { cdp } = deps;
  const capacity = deps.capacity ?? DEFAULT_CAPACITY;
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const ring = createRing(capacity);
  let nextId = 1;
  let slots = new Map<string, Slot>();
  // Bumped by stop()/clear(): async work that started earlier must not touch newer state.
  let gen = 0;
  let stopCurrent: (() => void) | undefined;
  const listeners = new Set<(changed: HistoryEntry[]) => void>();

  const emit = (changed: HistoryEntry[]): void => {
    if (changed.length > 0) for (const l of listeners) l(changed);
  };

  function slotFor(requestId: string, target: CdpTarget): Slot {
    let s = slots.get(requestId);
    if (!s) {
      // Bounded: requests that never finish and stray ExtraInfo must not accumulate.
      while (slots.size >= capacity) slots.delete(slots.keys().next().value as string);
      s = { target, startTs: 0, done: false, req: hop(), resp: hop() };
      slots.set(requestId, s);
    }
    return s;
  }

  function release(requestId: string, slot: Slot): void {
    if (slot.done && slot.resp.awaiting.length === 0 && slots.get(requestId) === slot) {
      slots.delete(requestId);
    }
  }

  function takeQueued(h: Hop, statusCode?: number): Extra | undefined {
    const head = h.queue[0];
    if (!head || (statusCode !== undefined && head.statusCode !== statusCode)) return undefined;
    return h.queue.shift();
  }

  function onRequest(target: CdpTarget, p: Events["Network.requestWillBeSent"][0]): void {
    const slot = slotFor(p.requestId, target);
    const changed: HistoryEntry[] = [];
    const redirect = p.redirectResponse;
    if (redirect && slot.id !== undefined) {
      const prevId = slot.id;
      const prevTs = slot.startTs;
      const expectExtra = p.redirectHasExtraInfo !== false;
      const extra = expectExtra ? takeQueued(slot.resp, redirect.status) : undefined;
      if (expectExtra && !extra) slot.resp.awaiting.push(prevId);
      const done = ring.update(prevId, (e) => ({
        ...e,
        state: "complete",
        durationMs: (p.timestamp - prevTs) * 1000,
        response: responseFromCdp(redirect, extra?.headers),
        flags: { ...e.flags, redirected: true },
      }));
      if (done) changed.push(done);
    }
    const id = nextId++;
    const queuedReq = takeQueued(slot.req);
    if (!queuedReq) slot.req.awaiting.push(id);
    const request = requestFromCdp(p.request, queuedReq?.headers);
    const body = inlineRequestBody(p.request);
    if (body) request.body = body;
    const entry: HistoryEntry = {
      id,
      requestId: p.requestId,
      contextType: deps.contextTypeOf(target.sessionId),
      resourceType: p.type ?? "Other",
      startedAt: p.wallTime * 1000,
      request,
      state: "pending",
      flags: {
        preflight: isPreflight(p.type, request.method, request.headers),
        fromCache: false,
        redirected: false,
        requestBodyIncomplete: false,
      },
    };
    if (target.sessionId) entry.sessionId = target.sessionId;
    slot.id = id;
    slot.target = target;
    slot.startTs = p.timestamp;
    slot.done = false;
    for (const old of ring.push(entry)) {
      const s = slots.get(old.requestId);
      if (s?.id === old.id) slots.delete(old.requestId);
    }
    changed.push(entry);
    emit(changed);
    if (p.request.hasPostData && !body) void completeRequestBody(id, target, p.requestId);
  }

  async function completeRequestBody(id: number, target: CdpTarget, requestId: string) {
    const g = gen;
    const fetched = await fetchRequestBody(cdp, target, requestId);
    if (g !== gen) return;
    const next = ring.update(id, (e) => ({
      ...e,
      ...(fetched && { request: { ...e.request, body: fetched.body } }),
      flags: { ...e.flags, requestBodyIncomplete: !fetched || fetched.lossy },
    }));
    if (next) emit([next]);
  }

  function onRequestExtra(target: CdpTarget, p: Events["Network.requestWillBeSentExtraInfo"][0]) {
    const slot = slotFor(p.requestId, target);
    const id = slot.req.awaiting.shift();
    if (id === undefined) {
      slot.req.queue.push({ headers: p.headers, statusCode: 0 });
      return;
    }
    const next = ring.update(id, (e) => ({
      ...e,
      request: { ...e.request, headers: wireHeaders(p.headers) },
    }));
    if (next) emit([next]);
  }

  function onResponse(_t: CdpTarget, p: Events["Network.responseReceived"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    const id = slot.id;
    const r = p.response;
    const expectExtra = p.hasExtraInfo !== false;
    const extra = expectExtra ? takeQueued(slot.resp, r.status) : undefined;
    if (expectExtra && !extra) slot.resp.awaiting.push(id);
    const response = responseFromCdp(r, extra?.headers);
    const next = ring.update(id, (e) => ({
      ...e,
      response,
      mimeType: r.mimeType,
      request: { ...e.request, httpVersion: response.httpVersion },
      flags: {
        ...e.flags,
        preflight: e.flags.preflight || p.type === "Preflight",
        fromCache: !!(r.fromDiskCache || r.fromServiceWorker || r.fromPrefetchCache),
      },
    }));
    if (next) emit([next]);
  }

  function onResponseExtra(target: CdpTarget, p: Events["Network.responseReceivedExtraInfo"][0]) {
    const slot = slotFor(p.requestId, target);
    const at = slot.resp.awaiting.findIndex(
      (id) => ring.get(id)?.response?.status === p.statusCode,
    );
    const idx = at >= 0 ? at : 0;
    const id = slot.resp.awaiting[idx];
    if (id === undefined) {
      slot.resp.queue.push({ headers: p.headers, statusCode: p.statusCode });
      return;
    }
    slot.resp.awaiting.splice(idx, 1);
    const next = ring.update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, headers: wireHeaders(p.headers) } }),
    }));
    if (next) emit([next]);
    release(p.requestId, slot);
  }

  function onFinished(_t: CdpTarget, p: Events["Network.loadingFinished"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    const { id, startTs, target } = slot;
    slot.done = true;
    release(p.requestId, slot);
    let fetchBody = false;
    const next = ring.update(id, (e) => {
      fetchBody = !!e.response && !bodyless(e) && p.encodedDataLength <= maxBody;
      const response =
        e.response && !fetchBody
          ? {
              ...e.response,
              body: bodyless(e) ? { base64: "" } : { base64: "", unavailable: "too large" },
            }
          : e.response;
      return {
        ...e,
        state: "complete",
        durationMs: (p.timestamp - startTs) * 1000,
        encodedBytes: p.encodedDataLength,
        ...(response && { response }),
      };
    });
    if (!next) return;
    emit([next]);
    if (fetchBody) void completeResponseBody(id, target, p.requestId);
  }

  async function completeResponseBody(id: number, target: CdpTarget, requestId: string) {
    const g = gen;
    const body = await fetchResponseBody(cdp, target, requestId);
    if (g !== gen) return;
    const next = ring.update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, body } }),
    }));
    if (next) emit([next]);
  }

  function onFailed(_t: CdpTarget, p: Events["Network.loadingFailed"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    slot.done = true;
    slot.resp.awaiting = [];
    release(p.requestId, slot);
    const next = ring.update(slot.id, (e) => ({
      ...e,
      state: "failed",
      durationMs: (p.timestamp - slot.startTs) * 1000,
      error: p.canceled ? `${p.errorText} (canceled)` : p.errorText,
    }));
    if (next) emit([next]);
  }

  return {
    start(tabId: number): () => void {
      stopCurrent?.();
      const mine = (t: CdpTarget): boolean => "tabId" in t && t.tabId === tabId;
      const on = <E extends keyof Events>(
        name: E,
        fn: (t: CdpTarget, p: Events[E][0]) => void,
      ): (() => void) => cdp.on(name, (t, p) => mine(t) && fn(t, p));
      const offs = [
        on("Network.requestWillBeSent", onRequest),
        on("Network.requestWillBeSentExtraInfo", onRequestExtra),
        on("Network.responseReceived", onResponse),
        on("Network.responseReceivedExtraInfo", onResponseExtra),
        on("Network.loadingFinished", onFinished),
        on("Network.loadingFailed", onFailed),
      ];
      let stopped = false;
      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        for (const off of offs) off();
        gen++;
        slots = new Map();
        if (stopCurrent === stop) stopCurrent = undefined;
      };
      stopCurrent = stop;
      return stop;
    },
    entries: (): readonly HistoryEntry[] => ring.entries(),
    get: (id: number): HistoryEntry | undefined => ring.get(id),
    onChange(l: (changed: HistoryEntry[]) => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    clear(): void {
      gen++;
      ring.clear();
      slots = new Map();
    },
  };
}
