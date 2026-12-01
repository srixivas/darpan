import type { PausedRecord, PausedStore } from "./types";

const STORE_KEY = "darpan.paused";

function isRecord(v: unknown): v is PausedRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.fetchRequestId === "string" &&
    typeof r.tabId === "number" &&
    (r.sessionId === undefined || typeof r.sessionId === "string")
  );
}

/** chrome.storage.session survives a service-worker restart but not a browser restart. */
export function chromePausedStore(): PausedStore {
  return {
    async load() {
      const got = await chrome.storage.session.get(STORE_KEY);
      const list: unknown = got[STORE_KEY];
      return Array.isArray(list) ? list.filter(isRecord) : [];
    },
    async save(items) {
      if (items.length > 0) await chrome.storage.session.set({ [STORE_KEY]: items });
      else await chrome.storage.session.remove(STORE_KEY);
    },
  };
}
