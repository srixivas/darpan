import { forward } from "../../state/intercept-actions";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const FORWARD_ACTION_ID = "intercept.forward";

export const forwardAction: ActionDef = {
  id: FORWARD_ACTION_ID,
  label: "Forward",
  icon: "▶",
  group: "Send",
  priority: 10,
  shortcut: {
    chord: "Mod+Enter",
    listKey: "F",
    sheetText: "Forward the selected item",
    listSheetText: "Forward (queue list focused)",
  },
  surfaces: ["intercept-item", "popup-queue"],
  primary: true,
  testId: "forward-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-item" && ctx.surface !== "popup-queue") {
      return disabledBecause("Unavailable on this surface");
    }
    return ctx.canAct ? ENABLED : disabledBecause("No paused item selected");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-item" || ctx.surface === "popup-queue") {
      forward(ctx.item, false);
    }
  },
};
