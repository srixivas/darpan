import type { InterceptSettings } from "../intercept-settings";
import type { AttachApi, SessionStore, TabEvents, TabInfo } from "./state";

const PROTOCOL_VERSION = "1.3";
const STORE_KEY = "darpan.session";
const SCOPE_KEY = "darpan.scope";
const TOGGLES_KEY = "darpan.intercept";
const RESUME_BANNER_KEY = "darpan.resumeBanner";
const SESSION_ALIVE_KEY = "darpan.sessionAlive";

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

export function chromeTabEvents(): TabEvents {
  return {
    onReplaced(l) {
      chrome.tabs.onReplaced.addListener(l);
      return () => chrome.tabs.onReplaced.removeListener(l);
    },
    isDiscarded: (tabId) =>
      chrome.tabs.get(tabId).then(
        (t) => t.discarded,
        () => false,
      ),
    onDiscarded(l) {
      const on = (tabId: number, change: { discarded?: boolean }): void => {
        if (change.discarded === true) l(tabId);
      };
      chrome.tabs.onUpdated.addListener(on);
      return () => chrome.tabs.onUpdated.removeListener(on);
    },
  };
}

/** Survives browser restarts; values are returned unvalidated, the binding checks them. */
export function chromeInterceptSettings(): InterceptSettings {
  return {
    async load() {
      const got = await chrome.storage.local.get([SCOPE_KEY, TOGGLES_KEY]);
      return { scope: got[SCOPE_KEY], toggles: got[TOGGLES_KEY] };
    },
    saveScope: (scope) => chrome.storage.local.set({ [SCOPE_KEY]: scope }),
    saveToggles: (toggles) => chrome.storage.local.set({ [TOGGLES_KEY]: toggles }),
    async loadResumeBanner() {
      const got = await chrome.storage.session.get(RESUME_BANNER_KEY);
      return got[RESUME_BANNER_KEY] === true;
    },
    async saveResumeBanner(show) {
      if (show) await chrome.storage.session.set({ [RESUME_BANNER_KEY]: true });
      else await chrome.storage.session.remove(RESUME_BANNER_KEY);
    },
    async checkAndMarkSessionAlive() {
      const got = await chrome.storage.session.get(SESSION_ALIVE_KEY);
      if (got[SESSION_ALIVE_KEY] === true) return true;
      await chrome.storage.session.set({ [SESSION_ALIVE_KEY]: true });
      return false;
    },
  };
}
