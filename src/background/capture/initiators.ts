import type { RequestInitiator } from "../../shared/initiator";
import type { CollectorDeps } from "./types";

type InitiatorRecord = {
  requestId: string;
  sessionId?: string;
  initiator: RequestInitiator;
};

export type InitiatorListener = (
  target: { requestId: string; sessionId?: string },
  initiator: RequestInitiator,
) => void;

export const initiatorKey = (requestId: string, sessionId?: string): string =>
  `${sessionId ?? "root"}:${requestId}`;

export const isBareOther = (i: RequestInitiator): boolean =>
  i.type === "other" && i.url === undefined && !i.frames?.length;

export type InitiatorStore = {
  record(requestId: string, sessionId: string | undefined, initiator: RequestInitiator): void;
  initiatorFor(requestId: string, sessionId?: string): RequestInitiator | undefined;
  onInitiator(cb: InitiatorListener): () => void;
  emit(requestId: string, sessionId: string | undefined, initiator: RequestInitiator): void;
  clear(): void;
};

/** Bounded per-tab initiator store with O(1) secondary lookup by requestId. */
export function createInitiatorStore(
  capacity: number,
  contextTypeOf: CollectorDeps["contextTypeOf"],
): InitiatorStore {
  const cap = Math.max(1, Math.floor(capacity));
  const byKey = new Map<string, InitiatorRecord>();
  const byRequestId = new Map<string, Set<string>>();
  const listeners = new Set<InitiatorListener>();

  function removeFromIndex(requestId: string, key: string): void {
    const keys = byRequestId.get(requestId);
    if (!keys) return;
    keys.delete(key);
    if (keys.size === 0) byRequestId.delete(requestId);
  }

  function record(
    requestId: string,
    sessionId: string | undefined,
    initiator: RequestInitiator,
  ): void {
    const key = initiatorKey(requestId, sessionId);
    if (byKey.has(key)) {
      byKey.delete(key);
    } else {
      while (byKey.size >= cap) {
        const oldestKey = byKey.keys().next().value as string;
        const oldest = byKey.get(oldestKey);
        byKey.delete(oldestKey);
        if (oldest) removeFromIndex(oldest.requestId, oldestKey);
      }
    }
    const rec: InitiatorRecord = { requestId, initiator };
    if (sessionId !== undefined) rec.sessionId = sessionId;
    byKey.set(key, rec);
    let keys = byRequestId.get(requestId);
    if (!keys) {
      keys = new Set();
      byRequestId.set(requestId, keys);
    }
    keys.add(key);
  }

  function initiatorFor(requestId: string, sessionId?: string): RequestInitiator | undefined {
    const exact = byKey.get(initiatorKey(requestId, sessionId));
    if (exact) return exact.initiator;
    // Only root Fetch (sessionId === undefined) falls back across sessions, and only to workers.
    if (sessionId !== undefined) return undefined;
    const keys = byRequestId.get(requestId);
    if (!keys) return undefined;
    for (const k of keys) {
      const rec = byKey.get(k);
      if (rec && contextTypeOf(rec.sessionId) === "worker") return rec.initiator;
    }
    return undefined;
  }

  function onInitiator(cb: InitiatorListener): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function emit(
    requestId: string,
    sessionId: string | undefined,
    initiator: RequestInitiator,
  ): void {
    const info: { requestId: string; sessionId?: string } = { requestId };
    if (sessionId !== undefined) info.sessionId = sessionId;
    for (const cb of listeners) {
      try {
        cb(info, initiator);
      } catch {
        // a faulty listener must not break capture
      }
    }
  }

  function clear(): void {
    byKey.clear();
    byRequestId.clear();
  }

  return { record, initiatorFor, onInitiator, emit, clear };
}
