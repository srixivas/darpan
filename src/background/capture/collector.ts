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
import type { HistoryEntry } from "./types";

const DEFAULT_CAPACITY = 5000;
const DEFAULT_MAX_BODY = 10 * 1024 * 1024;

type Events = ProtocolMapping.Events;
type Wire = Record<string, string>;

// Live state per requestId. ExtraInfo events can precede their main event, so they are stashed
// until the entry exists; the *Applied flags stop a redirect hop's extras landing on the wrong entry.
type Slot = {
  id?: number;
  sessionTarget: CdpTarget;
  startTs: number;
  reqExtra: Wire | undefined;
  reqExtraApplied: boolean;
  respExtra: Wire | undefined;
  respExtraApplied: boolean;
};

export type CollectorDeps = {
  cdp: Cdp;
  contextTypeOf(sessionId?: string): HistoryEntry["contextType"];
  capacity?: number;
  maxBodyBytes?: number;
};

export function createCollector(deps: CollectorDeps) {
  const { cdp } = deps;
  const capacity = deps.capacity ?? DEFAULT_CAPACITY;
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY;
  let list: HistoryEntry[] = [];
  let nextId = 1;
  let slots = new Map<string, Slot>();
  let stopCurrent: (() => void) | undefined;
  const listeners = new Set<(changed: HistoryEntry[]) => void>();

  const emit = (changed: HistoryEntry[]): void => {
    if (changed.length > 0) for (const l of listeners) l(changed);
  };

  // Entries are replaced, never mutated, so snapshots and emitted entries stay stable.
  const indexOf = (id: number): number => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i]?.id === id) return i;
    return -1;
  };

  function update(id: number, fn: (e: HistoryEntry) => HistoryEntry): HistoryEntry | undefined {
    const i = indexOf(id);
    const old = list[i];
    if (!old) return undefined; // evicted meanwhile
    const next = fn(old);
    list = list.map((e, j) => (j === i ? next : e));
    return next;
  }

  function slotFor(requestId: string, target: CdpTarget): Slot {
    let s = slots.get(requestId);
    if (!s) {
      s = {
        sessionTarget: target,
        startTs: 0,
        reqExtra: undefined,
        reqExtraApplied: false,
        respExtra: undefined,
        respExtraApplied: false,
      };
      slots.set(requestId, s);
    }
    return s;
  }

  function onRequest(target: CdpTarget, p: Events["Network.requestWillBeSent"][0]): void {
    const slot = slotFor(p.requestId, target);
    const changed: HistoryEntry[] = [];
    if (p.redirectResponse && slot.id !== undefined) {
      const prevTs = slot.startTs;
      const redirect = p.redirectResponse;
      const done = update(slot.id, (e) => ({
        ...e,
        state: "complete",
        durationMs: (p.timestamp - prevTs) * 1000,
        response: responseFromCdp(redirect, slot.respExtra),
        flags: { ...e.flags, redirected: true },
      }));
      if (done) changed.push(done);
      slot.respExtra = undefined;
      slot.respExtraApplied = false;
      slot.reqExtraApplied = false;
    }
    const request = requestFromCdp(p.request, slot.reqExtra);
    const body = inlineRequestBody(p.request);
    if (body) request.body = body;
    const entry: HistoryEntry = {
      id: nextId++,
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
    slot.reqExtraApplied = slot.reqExtra !== undefined;
    slot.reqExtra = undefined;
    slot.id = entry.id;
    slot.sessionTarget = target;
    slot.startTs = p.timestamp;
    list = [...list, entry].slice(-capacity);
    changed.push(entry);
    emit(changed);
    if (p.request.hasPostData && !body) void completeRequestBody(entry.id, target, p.requestId);
  }

  async function completeRequestBody(id: number, target: CdpTarget, requestId: string) {
    const body = await fetchRequestBody(cdp, target, requestId);
    const next = update(id, (e) =>
      body
        ? { ...e, request: { ...e.request, body } }
        : { ...e, flags: { ...e.flags, requestBodyIncomplete: true } },
    );
    if (next) emit([next]);
  }

  function onRequestExtra(target: CdpTarget, p: Events["Network.requestWillBeSentExtraInfo"][0]) {
    const slot = slotFor(p.requestId, target);
    if (slot.id === undefined || slot.reqExtraApplied) {
      slot.reqExtra = p.headers as Wire;
      return;
    }
    slot.reqExtraApplied = true;
    const next = update(slot.id, (e) => ({
      ...e,
      request: { ...e.request, headers: wireHeaders(p.headers) },
    }));
    if (next) emit([next]);
  }

  function onResponse(_t: CdpTarget, p: Events["Network.responseReceived"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    const r = p.response;
    const response = responseFromCdp(r, slot.respExtra);
    slot.respExtraApplied = slot.respExtra !== undefined;
    slot.respExtra = undefined;
    const next = update(slot.id, (e) => ({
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
    const id = slot.id;
    if (id === undefined || slot.respExtraApplied) {
      slot.respExtra = p.headers as Wire;
      return;
    }
    const cur = list[indexOf(id)];
    if (!cur?.response) {
      slot.respExtra = p.headers as Wire;
      return;
    }
    slot.respExtraApplied = true;
    const next = update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, headers: wireHeaders(p.headers) } }),
    }));
    if (next) emit([next]);
  }

  function onFinished(_t: CdpTarget, p: Events["Network.loadingFinished"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    slots.delete(p.requestId);
    const { id, startTs } = slot;
    const next = update(id, (e) => ({
      ...e,
      state: "complete",
      durationMs: (p.timestamp - startTs) * 1000,
      encodedBytes: p.encodedDataLength,
    }));
    if (!next) return;
    emit([next]);
    if (next.response) void completeResponseBody(id, slot.sessionTarget, p);
  }

  async function completeResponseBody(
    id: number,
    target: CdpTarget,
    p: Events["Network.loadingFinished"][0],
  ) {
    const body =
      p.encodedDataLength > maxBody
        ? { base64: "", unavailable: "too large" }
        : await fetchResponseBody(cdp, target, p.requestId);
    const next = update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, body } }),
    }));
    if (next) emit([next]);
  }

  function onFailed(_t: CdpTarget, p: Events["Network.loadingFailed"][0]): void {
    const slot = slots.get(p.requestId);
    if (slot?.id === undefined) return;
    slots.delete(p.requestId);
    const next = update(slot.id, (e) => ({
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
      const stop = (): void => {
        for (const off of offs) off();
        if (stopCurrent === stop) stopCurrent = undefined;
      };
      stopCurrent = stop;
      return stop;
    },
    entries: (): readonly HistoryEntry[] => list,
    get: (id: number): HistoryEntry | undefined => list[indexOf(id)],
    onChange(l: (changed: HistoryEntry[]) => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    clear(): void {
      list = [];
      slots = new Map();
    },
  };
}
