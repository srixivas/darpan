import { COMPRESSED_NOT_LOADED, onDemandBody } from "../../../shared/lazy-body";
import { send } from "../../state/bg-client";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const LOAD_BODY_ACTION_ID = "body.load";

export const loadBodyAction: ActionDef = {
  id: LOAD_BODY_ACTION_ID,
  label: (ctx) => {
    if (ctx.surface === "history-detail") {
      const demand = onDemandBody(ctx.entry.response?.body?.unavailable);
      return demand?.kind === "unknown" ? "Load body (size unknown)" : "Load anyway";
    }
    return "Load body";
  },
  icon: "↓",
  group: "Inspect",
  priority: 10,
  surfaces: ["history-detail", "intercept-item"],
  testId: "load-body",
  enabled: (ctx) => {
    if (ctx.surface === "intercept-item") {
      return ctx.item.bodyUnavailable === COMPRESSED_NOT_LOADED
        ? ENABLED
        : disabledBecause("Body cannot be loaded on demand");
    }
    if (ctx.surface === "history-detail") {
      const demand = onDemandBody(ctx.entry.response?.body?.unavailable);
      if (!demand || (demand.kind === "large" && !demand.loadable)) {
        return disabledBecause("Response body cannot be loaded on demand");
      }
      return ENABLED;
    }
    return disabledBecause("Unavailable on this surface");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-item" && ctx.item.bodyUnavailable === COMPRESSED_NOT_LOADED) {
      send({ type: "intercept.loadBody", id: ctx.item.id });
    } else if (ctx.surface === "history-detail") {
      send({ type: "history.loadBody", id: ctx.entry.id });
    }
  },
};
