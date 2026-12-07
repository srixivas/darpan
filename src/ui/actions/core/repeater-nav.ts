import { stepHistory } from "../../state/repeater-store";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const REPEATER_BACK_ACTION_ID = "repeater.back";
export const REPEATER_FORWARD_ACTION_ID = "repeater.forward";

export const repeaterBackAction: ActionDef = {
  id: REPEATER_BACK_ACTION_ID,
  label: "← Back",
  description: "Previous request in tab history",
  group: "Inspect",
  variant: "secondary",
  priority: 10,
  surfaces: ["repeater"],
  testId: "repeater-back",
  enabled: (ctx) => {
    if (ctx.surface !== "repeater" || !ctx.tab || ctx.tab.cursor <= 0) {
      return disabledBecause("No earlier request in tab history");
    }
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "repeater" && ctx.tab) {
      stepHistory(ctx.tab.id, -1);
    }
  },
};

export const repeaterForwardAction: ActionDef = {
  id: REPEATER_FORWARD_ACTION_ID,
  label: "Forward →",
  description: "Next request in tab history",
  group: "Inspect",
  variant: "secondary",
  priority: 20,
  surfaces: ["repeater"],
  testId: "repeater-forward",
  enabled: (ctx) => {
    if (
      ctx.surface !== "repeater" ||
      !ctx.tab ||
      ctx.tab.cursor < 0 ||
      ctx.tab.cursor >= ctx.tab.history.length - 1
    ) {
      return disabledBecause("No later request in tab history");
    }
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "repeater" && ctx.tab) {
      stepHistory(ctx.tab.id, 1);
    }
  },
};
