import { bindCapture } from "./capture-binding";
import { createCollector } from "./capture/collector";
import { bindIntercept } from "./intercept-binding";
import { chromeBadge } from "./intercept/badge";
import { createInterceptEngine } from "./intercept/engine";
import { chromePausedStore } from "./intercept/store";
import { createCdp } from "./session/cdp";
import {
  chromeAttachApi,
  chromeInterceptSettings,
  chromeSessionStore,
  chromeTabInfo,
} from "./session/adapters";
import { chromeDebuggerApi } from "./session/chrome-debugger";
import { createSessionManager } from "./session/manager";
import { createUiPortHub } from "./ui-port";
import { chromeIconApi, chromeIconStore } from "./ui/chrome-icon";
import { createIconAction } from "./ui/icon-action";

const UI_PATH = "src/ui/index.html";

// Everything below runs synchronously at top level so every chrome.* listener (including the
// engine's Fetch.requestPaused) exists before the service worker's first event is dispatched.
const cdp = createCdp(chromeDebuggerApi());
const manager = createSessionManager({
  cdp,
  attachApi: chromeAttachApi(),
  store: chromeSessionStore(),
  tabs: chromeTabInfo(),
  // Only called for child targets, which arrive after `engine` below exists.
  childSetupExtras: (child) => engine.childExtras(child),
});
const collector = createCollector({ cdp, contextTypeOf: (id) => manager.contextOf(id) });
bindCapture(manager, collector);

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
});
const intercept = bindIntercept({ manager, engine, cdp, settings: chromeInterceptSettings() });

// Started before the hub, so a restored session is in flight before any UI attach can arrive.
void intercept.start();

const icon = createIconAction({
  api: chromeIconApi(),
  store: chromeIconStore(),
  log: (msg, err) => console.warn(`[darpan] ${msg}`, err),
});
// Popup/side-panel settings are not persisted by Chrome across restarts, so re-apply every time.
void icon.start();
chrome.runtime.onStartup.addListener(() => void icon.start());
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
  ui: { get: () => icon.get(), setIconAction: (mode) => icon.set(mode) },
});

chrome.action.onClicked.addListener(() => {
  void icon.current().then((mode) => {
    if (mode === "dashboard") void chrome.tabs.create({ url: chrome.runtime.getURL(UI_PATH) });
  });
});
