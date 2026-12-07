import type { ProtocolMapping } from "devtools-protocol/types/protocol-mapping";
import type { Body } from "../../shared/http";
import { clampTabTitle } from "../../shared/tab/tab-title";
import { HARD_MAX_BODY_BYTES, isLazyBodyReason, onDemandBody } from "../../shared/lazy-body";
import { normalizeInitiator, type RequestInitiator } from "../../shared/initiator";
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
import { createBodyBudget } from "./budget";
import { createRing, type Ring } from "./ring";
import { finishEntry } from "./finish";
import { abandonOpen } from "./abandon";
import { createEarlyMarks, mergeMarks } from "./marks";
import { createInitiatorStore, initiatorKey, isBareOther } from "./initiators";
import type { Collector, CollectorDeps, HistoryEntry, InterceptMark } from "./types";

export type { Collector, CollectorDeps } from "./types";

const DEFAULT_CAPACITY = 5000;
const DEFAULT_MAX_BODY = 10 * 1024 * 1024;
const DEFAULT_AUTO_FETCH = 1024 * 1024;
const DEFAULT_BODY_BUDGET = 64 * 1024 * 1024;
const DEFAULT_REQUEST_BUDGET = 32 * 1024 * 1024;
// Slots whose request never completed (or whose ExtraInfo never came) are dropped after this.
const STALE_SLOT_MS = 2 * 60_000;
const SWEEP_EVERY = 128;
const EVICTED: Body = { base64: "", unavailable: "evicted" };

const responseBytes = (e: HistoryEntry): number => e.response?.body?.base64.length ?? 0;
const requestBytes = (e: HistoryEntry): number => e.request.body?.base64.length ?? 0;

/** Drops the response body of an entry, keeping its metadata; it can be fetched again. */
const evictResponse = (e: HistoryEntry): HistoryEntry => ({
  ...e,
  ...(e.response && {
    response: e.response.body?.base64 ? { ...e.response, body: EVICTED } : e.response,
  }),
});

/** Last resort: a request body cannot be fetched again, so it has its own, separate cap. */
const evictRequest = (e: HistoryEntry): HistoryEntry =>
  e.request.body?.base64 ? { ...e, request: { ...e.request, body: EVICTED } } : e;

type Events = ProtocolMapping.Events;

type Slot = {
  id?: number; // latest entry for this requestId
  requestId: string;
  target: CdpTarget;
  startTs: number;
  done: boolean;
  /** Last activity (ms), for sweeping slots that will never complete. */
  touched: number;
  hops: Hops;
  /** Decoded body bytes of the current hop so far (Network.dataReceived), if any arrived. */
  received?: number;
  initiator?: RequestInitiator;
};

export function createCollector(deps: CollectorDeps): Collector {
  const { cdp } = deps;
  const capacity = Math.max(1, Math.floor(deps.capacity ?? DEFAULT_CAPACITY));
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const autoFetchBytes = Math.min(deps.autoFetchBodyBytes ?? DEFAULT_AUTO_FETCH, maxBody);
  const now = deps.now ?? Date.now;
  const ring: Ring<HistoryEntry> = createRing(capacity);
  // Response bodies are evicted first and reloadable; request bodies only under their own cap.
  const budget = createBodyBudget(deps.bodyBudgetBytes ?? DEFAULT_BODY_BUDGET);
  const requestBudget = createBodyBudget(deps.requestBodyBudgetBytes ?? DEFAULT_REQUEST_BUDGET);
  // requestId -> id of its latest entry; outlives the slot, which is released once a response settles.
  const latest = new Map<string, number>();
  let tabId: number | undefined;
  // Bumped on every start(), so entries of two attaches to one reused tab id stay apart.
  let epoch = 0;
  let tabTitle: string | undefined;
  let incognito: boolean | undefined;
  let created = 0;
  let nextId = 1;
  let slots = new Map<string, Slot>();
  // Bumped by stop()/clear(): async work that started earlier must not touch newer state.
  let gen = 0;
  let stopCurrent: (() => void) | undefined;
  // Entries whose response body fetch is in flight, so stop() can say why the body never came.
  const fetching = new Set<number>();
  const listeners = new Set<(changed: HistoryEntry[]) => void>();
  const initiators = createInitiatorStore(capacity, deps.contextTypeOf);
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
    const key = initiatorKey(requestId, target.sessionId);
    let s = slots.get(key);
    if (!s) {
      // Bounded: requests that never finish and stray ExtraInfo must not accumulate.
      while (slots.size >= capacity) slots.delete(slots.keys().next().value as string);
      if (++created % SWEEP_EVERY === 0) sweep();
      s = { requestId, target, startTs: 0, done: false, touched: now(), hops: createHops() };
      slots.set(key, s);
    }
    s.touched = now();
    return s;
  }

  function sweep(): void {
    const cutoff = now() - STALE_SLOT_MS;
    for (const [key, s] of slots) {
      // A request still in flight may be long-lived (streaming); only settled or id-less slots go.
      if (s.touched < cutoff && (s.done || s.id === undefined)) slots.delete(key);
    }
  }

  /** Tracks the entry's body bytes and strips the oldest bodies while history is over budget. */
  function account(e: HistoryEntry): void {
    budget.set(e.id, responseBytes(e));
    requestBudget.set(e.id, requestBytes(e));
    const changed: HistoryEntry[] = [];
    for (const id of budget.evict()) {
      const next = ring.update(id, evictResponse);
      if (next) changed.push(next);
    }
    for (const id of requestBudget.evict()) {
      const next = ring.update(id, evictRequest);
      if (next) changed.push(next);
    }
    emit(changed);
  }

  function release(requestId: string, target: CdpTarget, slot: Slot): void {
    const key = initiatorKey(requestId, target.sessionId);
    if (slot.done && responseSettled(slot.hops) && slots.get(key) === slot) {
      slots.delete(key);
    }
  }

  function onRequest(target: CdpTarget, p: Events["Network.requestWillBeSent"][0]): void {
    // Handlers exist only between start() and stop(), so the tab is always known here.
    if (tabId === undefined) return;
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
    const hasGesture = Boolean(p.hasUserGesture);
    const rawInitiator = normalizeInitiator(p.initiator, hasGesture);
    const prevInitiator = redirect && slot.id !== undefined ? slot.initiator : undefined;
    let initiator = rawInitiator;
    if (prevInitiator && (!initiator || isBareOther(initiator))) {
      if (!isBareOther(prevInitiator) || prevInitiator.hasUserGesture) {
        initiator = {
          ...prevInitiator,
          hasUserGesture: prevInitiator.hasUserGesture || hasGesture,
          inheritedFromRedirect: true,
        };
      }
    }
    const entry: HistoryEntry = {
      id,
      requestId: p.requestId,
      tabId,
      tabEpoch: epoch,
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
    if (tabTitle) entry.tabTitle = tabTitle;
    if (incognito !== undefined) entry.incognito = incognito;
    if (initiator) entry.initiator = initiator;
    const early = earlyMarks.take(p.requestId);
    if (early) entry.flags = { ...entry.flags, ...early };
    slot.id = id;
    slot.target = target;
    slot.startTs = p.timestamp;
    slot.done = false;
    if (initiator) slot.initiator = initiator;
    else delete slot.initiator;
    delete slot.received;
    if (initiator) initiators.record(p.requestId, target.sessionId, initiator);
    for (const old of ring.push(entry)) {
      const oldKey = initiatorKey(old.requestId, old.sessionId);
      const s = slots.get(oldKey);
      if (s?.id === old.id) slots.delete(oldKey);
      if (latest.get(old.requestId) === old.id) latest.delete(old.requestId);
      budget.set(old.id, 0);
      requestBudget.set(old.id, 0);
    }
    latest.set(p.requestId, id);
    changed.push(entry);
    // Start fetches before emitting: a throwing listener must not cancel them.
    if (p.request.hasPostData && !body) void completeRequestBody(id, target, p.requestId);
    if (initiator) initiators.emit(p.requestId, target.sessionId, initiator);
    emit(changed);
    if (body) account(entry);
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
    if (next) {
      emit([next]);
      account(next);
    }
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

  function onResponse(target: CdpTarget, p: Events["Network.responseReceived"][0]): void {
    const slot = slots.get(initiatorKey(p.requestId, target.sessionId));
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
    release(p.requestId, target, slot);
  }

  function onData(target: CdpTarget, p: Events["Network.dataReceived"][0]): void {
    const slot = slots.get(initiatorKey(p.requestId, target.sessionId));
    if (slot?.id === undefined) return;
    slot.received = (slot.received ?? 0) + p.dataLength;
  }

  function onFinished(target: CdpTarget, p: Events["Network.loadingFinished"][0]): void {
    const slot = slots.get(initiatorKey(p.requestId, target.sessionId));
    if (slot?.id === undefined) return;
    const { id, startTs } = slot;
    const sizes = {
      encodedBytes: p.encodedDataLength,
      ...(slot.received !== undefined && { decodedBytes: slot.received }),
    };
    slot.done = true;
    release(p.requestId, target, slot);
    let fetchBody = false;
    const next = ring.update(id, (e) => {
      const done = finishEntry(e, sizes, (p.timestamp - startTs) * 1000, {
        maxBodyBytes: maxBody,
        autoFetchBytes,
      });
      fetchBody = done.fetchBody;
      return done.entry;
    });
    if (!next) return;
    if (fetchBody) void completeResponseBody(id, target, p.requestId);
    emit([next]);
  }

  async function completeResponseBody(
    id: number,
    target: CdpTarget,
    requestId: string,
    limit = maxBody,
  ) {
    const g = gen;
    fetching.add(id);
    const body = await fetchResponseBody(cdp, target, requestId, limit);
    fetching.delete(id);
    if (g !== gen) return;
    const next = ring.update(id, (e) => ({
      ...e,
      ...(e.response && { response: { ...e.response, body } }),
    }));
    if (next) {
      emit([next]);
      account(next);
    }
  }

  /**
   * Fetches a body again. On its own only the lazy reasons are fetched; `force` is the user's
   * "load anyway": a body of unknown size, or an over-cap one up to the hard max, which is also
   * the most that is kept.
   */
  function loadBody(id: number, opts: { force?: boolean } = {}): Promise<void> {
    const e = ring.get(id);
    const reason = e?.response?.body?.unavailable;
    if (!e || e.state !== "complete" || tabId === undefined || fetching.has(id)) {
      return Promise.resolve();
    }
    const onDemand = onDemandBody(reason);
    const forced =
      opts.force === true &&
      onDemand !== undefined &&
      (onDemand.kind === "unknown" || onDemand.loadable);
    if (!isLazyBodyReason(reason) && !forced) return Promise.resolve();
    const target: CdpTarget = { tabId, ...(e.sessionId && { sessionId: e.sessionId }) };
    return completeResponseBody(id, target, e.requestId, forced ? HARD_MAX_BODY_BYTES : maxBody);
  }

  function onFailed(target: CdpTarget, p: Events["Network.loadingFailed"][0]): void {
    const slot = slots.get(initiatorKey(p.requestId, target.sessionId));
    if (slot?.id === undefined) return;
    slot.done = true;
    abandonResponses(slot.hops);
    release(p.requestId, target, slot);
    const next = ring.update(slot.id, (e) => ({
      ...e,
      state: "failed",
      durationMs: (p.timestamp - slot.startTs) * 1000,
      error: p.canceled ? `${p.errorText} (canceled)` : p.errorText,
    }));
    if (next) emit([next]);
  }

  function latestFor(requestId: string): HistoryEntry | undefined {
    const id = latest.get(requestId);
    return id === undefined ? undefined : ring.get(id);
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
      const rootHit = slots
        .get(initiatorKey(requestId))
        ?.hops.resp.queue.find((x) => x.statusCode === statusCode);
      if (rootHit) return rootHit;
      for (const s of slots.values()) {
        if (s.requestId !== requestId) continue;
        const hit = s.hops.resp.queue.find((x) => x.statusCode === statusCode);
        if (hit) return hit;
      }
      return undefined;
    },
    initiatorFor: initiators.initiatorFor,
    onInitiator: initiators.onInitiator,
    setTabTitle(title: string): void {
      const next = clampTabTitle(title);
      // A blank title (e.g. mid-navigation) keeps the last known one.
      if (next === undefined) return;
      tabTitle = next;
      // Requests recorded before the title was known (capture starts while attaching) get it now.
      const filled: HistoryEntry[] = [];
      for (const e of ring.entries()) {
        if (e.tabEpoch !== epoch || e.tabTitle !== undefined) continue;
        const updated = ring.update(e.id, (old) => ({ ...old, tabTitle: next }));
        if (updated) filled.push(updated);
      }
      if (filled.length > 0) emit(filled);
    },
    setIncognito(value: boolean): void {
      incognito = value;
      const filled: HistoryEntry[] = [];
      for (const e of ring.entries()) {
        if (e.tabEpoch !== epoch || e.incognito !== undefined) continue;
        const updated = ring.update(e.id, (old) => ({ ...old, incognito: value }));
        if (updated) filled.push(updated);
      }
      if (filled.length > 0) emit(filled);
    },
    start(tab: number): () => void {
      stopCurrent?.();
      tabId = tab;
      epoch++;
      tabTitle = undefined;
      incognito = undefined;
      const mine = (t: CdpTarget): boolean => "tabId" in t && t.tabId === tab;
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
        initiators.clear();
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
    loadBody,
    sizes: () => ({
      slots: slots.size,
      latest: latest.size,
      fetching: fetching.size,
      budgeted: budget.size,
      queuedExtra: [...slots.values()].reduce(
        (n, s) => n + s.hops.req.queue.length + s.hops.resp.queue.length,
        0,
      ),
    }),
    clear(): void {
      gen++;
      fetching.clear();
      ring.clear();
      latest.clear();
      budget.clear();
      requestBudget.clear();
      slots = new Map();
      initiators.clear();
      earlyMarks.clear();
    },
  };
}
