import { forward } from "../../state/intercept-actions";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const FORWARD_INTERCEPT_ACTION_ID = "intercept.forwardIntercept";

export const forwardInterceptAction: ActionDef = {
  id: FORWARD_INTERCEPT_ACTION_ID,
  label: "Forward + intercept response",
  description: "Forward, then pause the response to edit it",
  icon: "⏭",
  group: "Send",
  priority: 20,
  shortcut: {
    chord: "Mod+Shift+Enter",
    listKey: "R",
    sheetText: "Forward and intercept its response",
    listSheetText: "Forward and intercept response (queue list focused)",
  },
  surfaces: ["intercept-item"],
  testId: "forward-intercept-response-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-item") return disabledBecause("Unavailable on this surface");
    if (ctx.item.stage !== "request") {
      return disabledBecause("Only requests have a response to intercept");
    }
    if (ctx.responsesOff) {
      return disabledBecause("Response interception is Off; choose Marked only or All");
    }
    return ctx.canAct ? ENABLED : disabledBecause("No paused request selected");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-item" && ctx.item.stage === "request" && !ctx.responsesOff) {
      forward(ctx.item, true);
    }
  },
};
