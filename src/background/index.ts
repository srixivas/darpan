import { isTrustedUiSender } from "../shared/trusted-sender";
import { isUiToBg, PORT_NAME, type BgToUi } from "../shared/messages";

const UI_PATH = "src/ui/index.html";

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL(UI_PATH) });
});

chrome.runtime.onConnect.addListener((port) => {
  const trusted =
    port.name === PORT_NAME &&
    port.sender !== undefined &&
    isTrustedUiSender(port.sender, chrome.runtime.id, chrome.runtime.getURL("src/ui/"));
  if (!trusted) {
    port.disconnect();
    return;
  }
  port.onMessage.addListener((msg: unknown) => {
    if (!isUiToBg(msg)) return;
    if (msg.type === "ping") {
      const reply: BgToUi = { type: "pong", version: chrome.runtime.getManifest().version };
      port.postMessage(reply);
    }
  });
});
