import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";
import type { CdpTarget } from "../session/cdp";
import { fetchRequestBody, fetchResponseBody } from "./bodies";
import {
  inlineRequestBody,
  isPreflight,
  requestFromCdp,
  responseFromCdp,
  wireHeaders,
} from "./convert";
import {
  abandonResponses,
  claimRequestExtra,
  claimResponseExtra,
  createHops,
  resolveRequestExtra,
  resolveResponseExtra,
  responseSettled,
  skipsRequestExtra,
  type Hops,
} from "./extra-info";
import { createRing, type Ring } from "./ring";
import { finishEntry } from "./finish";
import { abandonOpen } from "./abandon";
import { createEarlyMarks, mergeMarks } from "./marks";
import type { Collector, CollectorDeps, HistoryEntry, InterceptMark } from "./types";

export type { Collector, CollectorDeps } from "./types";

const DEFAULT_CAPACITY = 5000;
const DEFAULT_MAX_BODY = 10 * 1024 * 1024;

type Events = ProtocolMapping.Events;

type Slot = {
  id?: number; // latest entry for this requestId
  target: CdpTarget;
  startTs: number;
  done: boolean;
  hops: Hops;
  /** Decoded body bytes of the current hop so far (Network.dataReceived), if any arrived. */
  received?: number;
};

export function createCollector(deps: CollectorDeps): Collector {
  const { cdp } = deps;
  const capacity = deps.capacity ?? DEFAULT_CAPACITY;
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const ring: Ring<HistoryEntry> = createRing(capacity);
  let nextId = 1;
  let slots = new Map<string, Slot>();
  // Bumped by stop()/clear(): async work that started earlier must not touch newer state.
  let gen = 0;
  let stopCurrent: (() => void) | undefined;
  // Entries whose response body fetch is in flight, so stop() can say why the body never came.
  const fetching = new Set<number>();
  const listeners = new Set<(changed: HistoryEntry[]) => void>();
  const earlyMarks = createEarlyMarks();

  const emit = (changed: HistoryEntry[]): void => {
    if (changed.length === 0) return;
    for (const l of listeners) {
      try {
        l(changed);
      } catch {
        // a faulty listener must not break capture
      }
    }
  };

  function slotFor(requestId: string, target: CdpTarget): Slot {
    let s = slots.get(requestId);
    if (!s) {
      // Bounded: requests that never finish and stray ExtraInfo must not accumulate.
      while (slots.size >= capacity) slots.delete(slots.keys().next().value as string);
      s = { target, startTs: 0, done: false, hops: createHops() };
      slots.set(requestId, s);
    }
    return s;
  }

  function release(requestId: string, slot: Slot): void {
    if (slot.done && responseSettled(slot.hops) && slots.get(requestId) === slot) {
      slots.delete(requestId);
    }
  }

  function onRequest(target: CdpTarget, p: Events["Network.requestWillBeSent"][0]): void {
    const slot = slotFor(p.requestId, target);
    const changed: HistoryEntry[] = [];
    const redirect = p.redirectResponse;
    if (redirect && slot.id !== undefined) {
      const prevId = slot.id;
      const prevTs = slot.startTs;
      const expectExtra = p.redirectHasExtraInfo !== false;
      const extra = claimResponseExtra(slot.hops, prevId, redirect.status, expectExtra);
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
    const queuedReq =
      redirect && skipsRequestExtra(redirect) ? undefined : claimRequestExtra(slot.hops, id);
    const cdpRequest = deps.cleanUrl
      ? { ...p.request, url: deps.cleanUrl(p.request.url) }
      : p.request;
    const request = requestFromCdp(cdpRequest, queuedReq?.headers);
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
    const early = earlyMarks.take(p.requestId);
    if (early) entry.flags = { ...entry.flags, ...early };
    slot.id = id;
    slot.target = target;
    slot.startTs = p.timestamp;
    slot.done = false;
    delete slot.received;
    for (const old of ring.push(entry)) {
      const s = slots.get(old.requestId);
      if (s?.id === old.id) slots.delete(old.requestId);
    }
    changed.push(entry);
    // Start fetches before emitting: a throwing listener must not cancel them.
    if (p.request.hasPostData && !body) void completeRequestBody(id, target, p.requestId);
    emit(changed);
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
    const id = resolveRequestExtra(slot.hops, p.headers);
    if (id === undefined) return;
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
    // ExtraInfo of a response the user replaced describes the original wire response (P3b Q5),
    // so it is discarded and the delivered headers from responseReceived are kept.
    const edited = !!ring.get(id)?.flags.responseEdited;
    if (edited) slot.hops.resp.queue.shift();
    const expectExtra = p.hasExtraInfo !== false && !edited;
    const extra = claimResponseExtra(slot.hops, id, r.status, expectExtra);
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
    const id = resolveResponseExtra(
      slot.hops,
      { headers: p.headers, statusCode: p.statusCode },
      (awaitingId) => ring.get(awaitingId)?.response?.status,
    );
    if (id === undefined) return;
    const next = ring.update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, headers: wireHeaders(p.headers) } }),
    }));
    if (next) emit([next]);
    release(p.requestId, slot);
  }

  function onData(_t: CdpTarget, p: Events["Network.dataReceived"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    slot.received = (slot.received ?? 0) + p.dataLength;
  }

  function onFinished(_t: CdpTarget, p: Events["Network.loadingFinished"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    const { id, startTs, target } = slot;
    const sizes = {
      encodedBytes: p.encodedDataLength,
      ...(slot.received !== undefined && { decodedBytes: slot.received }),
    };
    slot.done = true;
    release(p.requestId, slot);
    let fetchBody = false;
    const next = ring.update(id, (e) => {
      const done = finishEntry(e, sizes, (p.timestamp - startTs) * 1000, maxBody);
      fetchBody = done.fetchBody;
      return done.entry;
    });
    if (!next) return;
    if (fetchBody) void completeResponseBody(id, target, p.requestId);
    emit([next]);
  }

  async function completeResponseBody(id: number, target: CdpTarget, requestId: string) {
    const g = gen;
    fetching.add(id);
    const body = await fetchResponseBody(cdp, target, requestId);
    fetching.delete(id);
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
    abandonResponses(slot.hops);
    release(p.requestId, slot);
    const next = ring.update(slot.id, (e) => ({
      ...e,
      state: "failed",
      durationMs: (p.timestamp - slot.startTs) * 1000,
      error: p.canceled ? `${p.errorText} (canceled)` : p.errorText,
    }));
    if (next) emit([next]);
  }

  function latestFor(requestId: string): HistoryEntry | undefined {
    const id = slots.get(requestId)?.id;
    if (id !== undefined) return ring.get(id);
    // The slot is released once a response settles; an edited response is marked after that.
    const all = ring.entries();
    for (let i = all.length - 1; i >= 0; i--) if (all[i]?.requestId === requestId) return all[i];
    return undefined;
  }

  function markIntercept(requestId: string, mark: InterceptMark): void {
    const current = latestFor(requestId);
    // A request-stage mark may precede its own requestWillBeSent, so only a live entry takes it;
    // a response-stage mark always follows its request.
    if (current && (current.state === "pending" || mark.responseEdited !== undefined)) {
      const next = ring.update(current.id, (e) => ({
        ...e,
        flags: { ...e.flags, ...mergeMarks(e.flags, mark) },
      }));
      if (next) emit([next]);
      return;
    }
    earlyMarks.add(requestId, mark);
  }

  return {
    markIntercept,
    pendingResponseExtra(requestId, statusCode) {
      return slots.get(requestId)?.hops.resp.queue.find((x) => x.statusCode === statusCode);
    },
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
        on("Network.dataReceived", onData),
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
        earlyMarks.clear();
        emit(abandonOpen(ring, fetching));
        fetching.clear();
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
      fetching.clear();
      ring.clear();
      slots = new Map();
      earlyMarks.clear();
    },
  };
}
