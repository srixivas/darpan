import { bindCapture } from "./capture-binding";
import { createCollector } from "./capture/collector";
import { createCdp } from "./session/cdp";
import { chromeAttachApi, chromeSessionStore, chromeTabInfo } from "./session/adapters";
import { chromeDebuggerApi } from "./session/chrome-debugger";
import { createSessionManager } from "./session/manager";
import { createUiPortHub } from "./ui-port";

const UI_PATH = "src/ui/index.html";

// Everything below runs synchronously at top level so every chrome.* listener exists before
// the service worker's first event is dispatched.
const cdp = createCdp(chromeDebuggerApi());
const manager = createSessionManager({
  cdp,
  attachApi: chromeAttachApi(),
  store: chromeSessionStore(),
  tabs: chromeTabInfo(),
});
const collector = createCollector({ cdp, contextTypeOf: (id) => manager.contextOf(id) });
bindCapture(manager, collector);

// Started before the hub, so a restored session is in flight before any UI attach can arrive.
manager.restore().catch(() => undefined);

createUiPortHub({
  ports: { onConnect: (l) => chrome.runtime.onConnect.addListener(l) },
  extensionId: chrome.runtime.id,
  uiBaseUrl: chrome.runtime.getURL("src/ui/"),
  version: () => chrome.runtime.getManifest().version,
  manager,
  collector,
});

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL(UI_PATH) });
});
