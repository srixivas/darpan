import type { IconAction } from "../../shared/dto";
import type { IconApi, IconStore } from "./icon-action";

const KEY = "darpan.ui";

export function chromeIconApi(): IconApi {
  const api: IconApi = {
    setPopup: (popup) => chrome.action.setPopup({ popup }),
  };
  // sidePanel is newer than the manifest minimum on some builds; feature-detect it.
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
