import { closeTab, duplicateTab, sendTab } from "../../state/repeater-store";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const REPEATER_TAB_SEND_ACTION_ID = "repeater.tab.send";
export const REPEATER_TAB_DUPLICATE_ACTION_ID = "repeater.tab.duplicate";
export const REPEATER_TAB_RENAME_ACTION_ID = "repeater.tab.rename";
export const REPEATER_TAB_CLOSE_ACTION_ID = "repeater.tab.close";

export const repeaterTabSendAction: ActionDef = {
  id: REPEATER_TAB_SEND_ACTION_ID,
  label: (ctx) => (ctx.surface === "repeater-tab" && ctx.sending ? "Sending…" : "Send"),
  icon: "▶",
  group: "Send",
  priority: 10,
  surfaces: ["repeater-tab"],
  testId: "repeater-tab-send",
  enabled: (ctx) => {
    if (ctx.surface !== "repeater-tab") return disabledBecause("Unavailable on this surface");
    if (ctx.online === false) return disabledBecause("Disconnected from background");
    if (ctx.sending) return disabledBecause("Request is currently sending");
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "repeater-tab") {
      sendTab(ctx.tab.id);
    }
  },
};

export const repeaterTabDuplicateAction: ActionDef = {
  id: REPEATER_TAB_DUPLICATE_ACTION_ID,
  label: "Duplicate",
  icon: "⧉",
  group: "Edit",
  priority: 10,
  surfaces: ["repeater-tab"],
  testId: "repeater-tab-duplicate",
  enabled: (ctx) =>
    ctx.surface === "repeater-tab" ? ENABLED : disabledBecause("Unavailable on this surface"),
  run: (ctx) => {
    if (ctx.surface === "repeater-tab") {
      duplicateTab(ctx.tab.id);
    }
  },
};

export const repeaterTabRenameAction: ActionDef = {
  id: REPEATER_TAB_RENAME_ACTION_ID,
  label: "Rename",
  icon: "✎",
  group: "Edit",
  priority: 20,
  surfaces: ["repeater-tab"],
  testId: "repeater-tab-rename",
  enabled: (ctx) => {
    if (ctx.surface !== "repeater-tab") return disabledBecause("Unavailable on this surface");
    return ctx.onRename ? ENABLED : disabledBecause("Rename unavailable");
  },
  run: (ctx) => {
    if (ctx.surface === "repeater-tab") {
      ctx.onRename?.(ctx.tab);
    }
  },
};

export const repeaterTabCloseAction: ActionDef = {
  id: REPEATER_TAB_CLOSE_ACTION_ID,
  label: "Close",
  icon: "×",
  group: "Danger",
  priority: 10,
  danger: true,
  surfaces: ["repeater-tab"],
  testId: "repeater-tab-close",
  enabled: (ctx) =>
    ctx.surface === "repeater-tab" ? ENABLED : disabledBecause("Unavailable on this surface"),
  run: (ctx) => {
    if (ctx.surface === "repeater-tab") {
      closeTab(ctx.tab.id);
    }
  },
};
