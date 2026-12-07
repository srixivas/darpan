import { requestEntryFocus } from "../../state/focus-entry";
import {
  cancelRepeaterFocus,
  isIncognitoHandoffSource,
  requestRepeaterFocus,
} from "../../state/focus-repeater";
import { openDashboard, openSurface, sidePanelSupported } from "../../state/open-surface";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const POPUP_OPEN_REPEATER_ACTION_ID = "popup.openInRepeater";
export const POPUP_INSPECT_HISTORY_ACTION_ID = "popup.inspectHistory";

export function openRecentEntryInRepeater(entryId: number): void {
  // An incognito source never hands an entry to the dashboard (matches the panel path).
  const toDashboard = () =>
    isIncognitoHandoffSource().then((incognito) =>
      openDashboard(incognito ? {} : { section: "Repeater", entryId, nonce: crypto.randomUUID() }),
    );
  if (!sidePanelSupported()) {
    void toDashboard();
    return;
  }
  // First call: the side panel needs this click's user gesture.
  const opened = openSurface("sidepanel");
  const written = requestRepeaterFocus(entryId, "sidepanel");
  void opened.then((ok) => {
    if (ok) return;
    // Route the dashboard only if nothing consumed the request: never both.
    void cancelRepeaterFocus(written).then((free) => free && toDashboard());
  });
}

export const popupOpenInRepeaterAction: ActionDef = {
  id: POPUP_OPEN_REPEATER_ACTION_ID,
  label: "Open in Repeater",
  icon: "↻",
  group: "Send",
  priority: 10,
  surfaces: ["popup-recent"],
  testId: "popup-context-repeater",
  enabled: (ctx) =>
    ctx.surface === "popup-recent" ? ENABLED : disabledBecause("Unavailable on this surface"),
  run: (ctx) => {
    if (ctx.surface === "popup-recent") {
      openRecentEntryInRepeater(ctx.summary.id);
    }
  },
};

export const popupInspectHistoryAction: ActionDef = {
  id: POPUP_INSPECT_HISTORY_ACTION_ID,
  label: "Inspect in History",
  icon: "🔍",
  group: "Inspect",
  priority: 10,
  surfaces: ["popup-recent"],
  testId: "popup-context-inspect",
  enabled: (ctx) =>
    ctx.surface === "popup-recent" ? ENABLED : disabledBecause("Unavailable on this surface"),
  run: (ctx) => {
    if (ctx.surface === "popup-recent") {
      void openSurface("sidepanel");
      requestEntryFocus(ctx.summary.id);
    }
  },
};
