import type { ActionRegistry } from "../registry";
import type { ActionDef } from "../types";
import { COPY_CURL_ACTION_ID, copyCurlAction } from "./copy-curl";
import { COPY_LLM_ACTION_ID, copyLlmAction, entryToLlmSource } from "./copy-llm";
import { DROP_ACTION_ID, dropAction } from "./drop";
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
  REPEATER_BACK_ACTION_ID,
  REPEATER_FORWARD_ACTION_ID,
  repeaterBackAction,
  repeaterForwardAction,
} from "./repeater-nav";
import { REPEATER_SEND_ACTION_ID, repeaterSendAction } from "./repeater-send";
import { SEND_TO_REPEATER_ACTION_ID, sendToRepeaterAction } from "./send-to-repeater";

export {
  COPY_CURL_ACTION_ID,
  COPY_LLM_ACTION_ID,
  DROP_ACTION_ID,
  DROP_MATCHING_ACTION_ID,
  DROP_SELECTED_ACTION_ID,
  FORWARD_ACTION_ID,
  FORWARD_ALL_ACTION_ID,
  FORWARD_INTERCEPT_ACTION_ID,
  FORWARD_MATCHING_ACTION_ID,
  FORWARD_SELECTED_ACTION_ID,
  LOAD_BODY_ACTION_ID,
  OPEN_DASHBOARD_ACTION_ID,
  OPEN_SIDEPANEL_ACTION_ID,
  PASTE_CURL_ACTION_ID,
  REPEATER_BACK_ACTION_ID,
  REPEATER_FORWARD_ACTION_ID,
  REPEATER_SEND_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  copyCurlAction,
  copyLlmAction,
  dropAction,
  dropMatchingAction,
  dropSelectedAction,
  entryToLlmSource,
  forwardAction,
  forwardAllAction,
  forwardInterceptAction,
  forwardMatchingAction,
  forwardSelectedAction,
  loadBodyAction,
  openDashboardAction,
  openSidePanelAction,
  pasteCurlAction,
  repeaterBackAction,
  repeaterForwardAction,
  repeaterSendAction,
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
  loadBodyAction,
  repeaterSendAction,
  repeaterBackAction,
  repeaterForwardAction,
  pasteCurlAction,
  openSidePanelAction,
  openDashboardAction,
];

export function registerCoreActions(registry: ActionRegistry): () => void {
  const cleanups = CORE_ACTIONS.map((def) => registry.registerAction(def, { core: true }));
  return () => {
    for (const dispose of cleanups) dispose();
  };
}
