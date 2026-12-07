import { PLUGINS } from "@darpan-extensions";
import { bindCapture } from "./capture-binding";
import { createCollector } from "./capture/collector";
import { createFetchDispatcher } from "./fetch-dispatcher";
import { bindIntercept } from "./intercept-binding";
import { chromeBadge } from "./intercept/badge";
import { createInterceptEngine } from "./intercept/engine";
import { chromePausedStore } from "./intercept/store";
import { createPluginHost } from "./plugins/host";
import { createRepeaterEngine } from "./repeater/engine";
import { chromeMarkerSecretStore, createMarkerSecret } from "./repeater/marker-secret";
import { createCdp } from "./session/cdp";
import {
  chromeAttachApi,
  chromeInterceptSettings,
  chromeSessionStore,
  chromeTabEvents,
  chromeTabInfo,
} from "./session/adapters";
import { chromeDebuggerApi } from "./session/chrome-debugger";
import { createSessionManager } from "./session/manager";
import { stripMarker } from "./repeater/request";
import { createUiPortHub } from "./ui-port";
import { chromeIconApi, chromeIconStore } from "./ui/chrome-icon";
import { createIconAction } from "./ui/icon-action";
import { dashboardOpen, openDashboard } from "./ui/open-dashboard";
import { createResponsibleUse } from "./ui/responsible-use";
import { ACK_STORAGE_KEY } from "../shared/responsible-use/ack";

// Everything below runs synchronously at top level so every chrome.* listener (including the
// dispatcher's Fetch.requestPaused) exists before the service worker's first event is dispatched.
const cdp = createCdp(chromeDebuggerApi());
const responsibleUse = createResponsibleUse();
const markerSecret = createMarkerSecret(chromeMarkerSecretStore());
void markerSecret.get().catch(() => undefined);
const dispatcher = createFetchDispatcher({
  cdp,
  sessions: () => manager.sessions(),
  markerSecret,
});
const manager = createSessionManager({
  cdp,
  attachApi: chromeAttachApi(),
  store: chromeSessionStore(),
  tabs: chromeTabInfo(),
  tabEvents: chromeTabEvents(),
  // Only called for child targets, which arrive after the engines below exist.
  childSetupExtras: (child) => dispatcher.childExtras(child),
  canAttach: () => responsibleUse.isAcked(),
});
const collector = createCollector({
  cdp,
  contextTypeOf: (id) => manager.contextOf(id),
  cleanUrl: (url) => stripMarker(url, markerSecret.peek()),
});
bindCapture(manager, collector, {
  isIncognito: async (id) => {
    try {
      return (await chrome.tabs.get(id)).incognito;
    } catch {
      return undefined;
    }
  },
  onTitle: (listener) =>
    chrome.tabs.onUpdated.addListener((id, change, tab) => {
      if (change.title !== undefined || change.url !== undefined) listener(id, tab.title ?? "");
    }),
});

const pluginHost = createPluginHost(PLUGINS);

// The worker is going away: cancel hooks so nothing waits on them.
chrome.runtime.onSuspend.addListener(() => pluginHost.abortInFlight());

const engine = createInterceptEngine({
  cdp,
  tabId: () => {
    const s = manager.getState();
    return s.kind === "attached" || s.kind === "attaching" ? s.tabId : null;
  },
  sessions: () => manager.sessions(),
  store: chromePausedStore(),
  collector,
  badge: chromeBadge(),
  now: () => Date.now(),
  fetch: dispatcher.interceptPort,
  plugins: pluginHost,
});
const repeater = createRepeaterEngine({
  cdp,
  tabId: () => {
    const s = manager.getState();
    return s.kind === "attached" ? s.tabId : null;
  },
  tabUrl: async () => {
    const s = manager.getState();
    if (s.kind !== "attached") return null;
    try {
      const tab = await chrome.tabs.get(s.tabId);
      return tab.url ?? s.url;
    } catch {
      return s.url;
    }
  },
  sessions: () => manager.sessions(),
  fetch: dispatcher.repeaterPort,
  makeToken: async () => `${await markerSecret.get()}.${crypto.randomUUID().replace(/-/g, "")}`,
  now: () => Date.now(),
});
manager.onState((s) => {
  repeater.onSessionChange(s.kind === "attached" || s.kind === "attaching" ? s.tabId : null);
});
const intercept = bindIntercept({ manager, engine, cdp, settings: chromeInterceptSettings() });

// Started before the hub, so a restored session is in flight before any UI attach can arrive.
const responsibleUseLoaded = responsibleUse.load();
void responsibleUseLoaded.then(() => intercept.start());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && ACK_STORAGE_KEY in changes) {
    void responsibleUse.load();
  }
});

const icon = createIconAction({
  api: chromeIconApi(),
  store: chromeIconStore(),
  log: (msg, err) => console.warn(`[darpan] ${msg}`, err),
});
// Popup/side-panel settings are not persisted by Chrome across restarts, so re-apply every time.
void icon.start();
chrome.runtime.onStartup.addListener(() => {
  void icon.start();
  void intercept.onBrowserStartup();
});
chrome.runtime.onInstalled.addListener(() => void icon.start());

createUiPortHub({
  ports: { onConnect: (l) => chrome.runtime.onConnect.addListener(l) },
  extensionId: chrome.runtime.id,
  uiBaseUrl: chrome.runtime.getURL("src/ui/"),
  version: () => chrome.runtime.getManifest().version,
  manager: {
    attach: (tabId) => intercept.attach(tabId),
    detach: () => intercept.detach(),
    getState: () => manager.getState(),
    onState: (l) => manager.onState(l),
  },
  collector,
  intercept,
  repeater,
  dashboardOpen,
  ui: {
    get: () => ({ ...icon.get(), responsibleUseAcked: responsibleUse.isAcked() }),
    whenReady: () => responsibleUseLoaded,
    setIconAction: (mode) => icon.set(mode),
    acceptResponsibleUse: (version) => responsibleUse.accept(version),
  },
  plugins: pluginHost,
});

chrome.action.onClicked.addListener(() => {
  void icon.current().then((mode) => {
    if (mode === "dashboard") void openDashboard();
  });
});
