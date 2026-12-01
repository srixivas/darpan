import type { IconAction } from "../../shared/dto";
import type { IconApi, IconStore } from "./icon-action";

const KEY = "darpan.ui";

export function chromeIconApi(): IconApi {
  const api: IconApi = {
    setPopup: (popup) => chrome.action.setPopup({ popup }),
  };
  // Chrome has had sidePanel since 114; some other Chromium-based browsers lack it, so feature-detect.
  if (typeof chrome.sidePanel?.setPanelBehavior === "function") {
    api.setOpenPanelOnActionClick = (on) =>
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: on });
  }
  return api;
}

export function chromeIconStore(): IconStore {
  return {
    async load() {
      return (await chrome.storage.local.get(KEY))[KEY];
    },
    save: (iconAction: IconAction) => chrome.storage.local.set({ [KEY]: { iconAction } }),
  };
}
