import type { ActionRegistry } from "../registry";
import type { ActionDef } from "../types";
import { COPY_CURL_ACTION_ID, copyCurlAction } from "./copy-curl";
import { COPY_LLM_ACTION_ID, copyLlmAction, entryToLlmSource } from "./copy-llm";
import { COPY_URL_ACTION_ID, copyUrlAction } from "./copy-url";
import { DROP_ACTION_ID, dropAction } from "./drop";
import { EXPORT_BUNDLE_ACTION_ID, exportBundleAction } from "./export-bundle";
import { FORWARD_ACTION_ID, forwardAction } from "./forward";
import { FORWARD_INTERCEPT_ACTION_ID, forwardInterceptAction } from "./forward-intercept";
import {
  OPEN_DASHBOARD_ACTION_ID,
  OPEN_SIDEPANEL_ACTION_ID,
  openDashboardAction,
  openSidePanelAction,
} from "./header";
import {
  DROP_MATCHING_ACTION_ID,
  DROP_SELECTED_ACTION_ID,
  FORWARD_ALL_ACTION_ID,
  FORWARD_MATCHING_ACTION_ID,
  FORWARD_SELECTED_ACTION_ID,
  dropMatchingAction,
  dropSelectedAction,
  forwardAllAction,
  forwardMatchingAction,
  forwardSelectedAction,
} from "./intercept-bulk";
import { LOAD_BODY_ACTION_ID, loadBodyAction } from "./load-body";
import { PASTE_CURL_ACTION_ID, pasteCurlAction } from "./paste-curl";
import {
  POPUP_INSPECT_HISTORY_ACTION_ID,
  POPUP_OPEN_REPEATER_ACTION_ID,
  openRecentEntryInRepeater,
  popupInspectHistoryAction,
  popupOpenInRepeaterAction,
} from "./popup-recent";
import {
  REPEATER_BACK_ACTION_ID,
  REPEATER_FORWARD_ACTION_ID,
  repeaterBackAction,
  repeaterForwardAction,
} from "./repeater-nav";
import { REPEATER_SEND_ACTION_ID, repeaterSendAction } from "./repeater-send";
import {
  REPEATER_TAB_CLOSE_ACTION_ID,
  REPEATER_TAB_DUPLICATE_ACTION_ID,
  REPEATER_TAB_RENAME_ACTION_ID,
  REPEATER_TAB_SEND_ACTION_ID,
  repeaterTabCloseAction,
  repeaterTabDuplicateAction,
  repeaterTabRenameAction,
  repeaterTabSendAction,
} from "./repeater-tab";
import { SEND_TO_REPEATER_ACTION_ID, sendToRepeaterAction } from "./send-to-repeater";

export {
  COPY_CURL_ACTION_ID,
  COPY_LLM_ACTION_ID,
  COPY_URL_ACTION_ID,
  DROP_ACTION_ID,
  DROP_MATCHING_ACTION_ID,
  DROP_SELECTED_ACTION_ID,
  EXPORT_BUNDLE_ACTION_ID,
  FORWARD_ACTION_ID,
  FORWARD_ALL_ACTION_ID,
  FORWARD_INTERCEPT_ACTION_ID,
  FORWARD_MATCHING_ACTION_ID,
  FORWARD_SELECTED_ACTION_ID,
  LOAD_BODY_ACTION_ID,
  OPEN_DASHBOARD_ACTION_ID,
  OPEN_SIDEPANEL_ACTION_ID,
  PASTE_CURL_ACTION_ID,
  POPUP_INSPECT_HISTORY_ACTION_ID,
  POPUP_OPEN_REPEATER_ACTION_ID,
  REPEATER_BACK_ACTION_ID,
  REPEATER_FORWARD_ACTION_ID,
  REPEATER_SEND_ACTION_ID,
  REPEATER_TAB_CLOSE_ACTION_ID,
  REPEATER_TAB_DUPLICATE_ACTION_ID,
  REPEATER_TAB_RENAME_ACTION_ID,
  REPEATER_TAB_SEND_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  copyCurlAction,
  copyLlmAction,
  copyUrlAction,
  dropAction,
  dropMatchingAction,
  dropSelectedAction,
  entryToLlmSource,
  exportBundleAction,
  forwardAction,
  forwardAllAction,
  forwardInterceptAction,
  forwardMatchingAction,
  forwardSelectedAction,
  loadBodyAction,
  openDashboardAction,
  openRecentEntryInRepeater,
  openSidePanelAction,
  pasteCurlAction,
  popupInspectHistoryAction,
  popupOpenInRepeaterAction,
  repeaterBackAction,
  repeaterForwardAction,
  repeaterSendAction,
  repeaterTabCloseAction,
  repeaterTabDuplicateAction,
  repeaterTabRenameAction,
  repeaterTabSendAction,
  sendToRepeaterAction,
};

export const CORE_ACTIONS: readonly ActionDef[] = [
  forwardAction,
  forwardInterceptAction,
  dropAction,
  forwardAllAction,
  forwardSelectedAction,
  dropSelectedAction,
  forwardMatchingAction,
  dropMatchingAction,
  sendToRepeaterAction,
  copyCurlAction,
  copyLlmAction,
  exportBundleAction,
  copyUrlAction,
  loadBodyAction,
  repeaterSendAction,
  repeaterBackAction,
  repeaterForwardAction,
  repeaterTabSendAction,
  repeaterTabDuplicateAction,
  repeaterTabRenameAction,
  repeaterTabCloseAction,
  pasteCurlAction,
  popupOpenInRepeaterAction,
  popupInspectHistoryAction,
  openSidePanelAction,
  openDashboardAction,
];

export function registerCoreActions(registry: ActionRegistry): () => void {
  const cleanups = CORE_ACTIONS.map((def) => registry.registerAction(def, { core: true }));
  return () => {
    for (const dispose of cleanups) dispose();
  };
}
