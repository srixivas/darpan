import type { AttachApi, SessionStore, TabInfo } from "./state";

const PROTOCOL_VERSION = "1.3";
const STORE_KEY = "darpan.session";

export function chromeAttachApi(): AttachApi {
  return {
    attach: (tabId) => chrome.debugger.attach({ tabId }, PROTOCOL_VERSION),
    detach: (tabId) => chrome.debugger.detach({ tabId }),
  };
}

export function chromeSessionStore(): SessionStore {
  return {
    async load() {
      const got = await chrome.storage.session.get(STORE_KEY);
      const rec: unknown = got[STORE_KEY];
      const tabId = (rec as { tabId?: unknown } | undefined)?.tabId;
      return typeof tabId === "number" ? { tabId } : null;
    },
    async save(rec) {
      if (rec) await chrome.storage.session.set({ [STORE_KEY]: rec });
      else await chrome.storage.session.remove(STORE_KEY);
    },
  };
}

export function chromeTabInfo(): TabInfo {
  return {
    // A missing tab rejects; the manager treats null as "unknown" and onDetach corrects it.
    get: (tabId) =>
      chrome.tabs.get(tabId).then(
        (t) => ({ title: t.title ?? "", url: t.url ?? "" }),
        () => null,
      ),
  };
}
