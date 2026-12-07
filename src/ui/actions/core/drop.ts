import { drop } from "../../state/intercept-actions";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const DROP_ACTION_ID = "intercept.drop";

export const dropAction: ActionDef = {
  id: DROP_ACTION_ID,
  label: "Drop",
  icon: "✕",
  group: "Danger",
  priority: 10,
  shortcut: {
    chord: "Mod+D",
    listKey: "D",
    sheetText: "Drop the selected item",
    listSheetText: "Drop (queue list focused)",
  },
  surfaces: ["intercept-item", "popup-queue"],
  danger: true,
  testId: "drop-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-item" && ctx.surface !== "popup-queue") {
      return disabledBecause("Unavailable on this surface");
    }
    return ctx.canAct ? ENABLED : disabledBecause("No paused item selected");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-item" || ctx.surface === "popup-queue") {
      drop(ctx.item);
    }
  },
};
