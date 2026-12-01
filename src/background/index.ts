import { isUiToBg, PORT_NAME, type BgToUi } from "../shared/messages";

const UI_PATH = "src/ui/index.html";

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL(UI_PATH) });
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME || port.sender?.id !== chrome.runtime.id) return port.disconnect();
  port.onMessage.addListener((msg: unknown) => {
    if (!isUiToBg(msg)) return;
    if (msg.type === "ping") {
      const reply: BgToUi = { type: "pong", version: chrome.runtime.getManifest().version };
      port.postMessage(reply);
    }
  });
});
