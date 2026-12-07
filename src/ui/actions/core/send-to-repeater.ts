import { repeaterNameForRequest, sendToRepeater } from "../../state/repeater-store";
import { sendEntryToRepeater } from "../../state/send-entry";
import { resolveHistoryEntry } from "../context";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const SEND_TO_REPEATER_ACTION_ID = "send-to-repeater";

export const sendToRepeaterAction: ActionDef = {
  id: SEND_TO_REPEATER_ACTION_ID,
  label: "Send to Repeater",
  icon: "↻",
  group: "Send",
  priority: 30,
  shortcut: {
    chord: "Mod+R",
    sheetText: "Send selected request to Repeater",
  },
  surfaces: ["history-detail", "history-row", "intercept-item"],
  secondary: true,
  testId: "send-to-repeater",
  enabled: (ctx) => {
    if (ctx.surface === "history-detail" || ctx.surface === "history-row") {
      return ENABLED;
    }
    if (ctx.surface === "intercept-item") {
      if (ctx.item.stage !== "request") {
        return disabledBecause("Only requests can be sent to Repeater");
      }
      if (ctx.raw === undefined) {
        return disabledBecause("Request is still loading");
      }
      return ENABLED;
    }
    return disabledBecause("Unavailable on this surface");
  },
  run: async (ctx) => {
    if (ctx.surface === "history-detail") {
      sendEntryToRepeater(ctx.entry);
      return;
    }
    if (ctx.surface === "history-row") {
      const entry = await resolveHistoryEntry(ctx);
      if (entry) sendEntryToRepeater(entry);
      return;
    }
    if (ctx.surface === "intercept-item") {
      if (ctx.item.stage !== "request" || ctx.raw === undefined) return;
      sendToRepeater(ctx.raw, repeaterNameForRequest(ctx.item.method, ctx.item.url), {
        scheme: ctx.item.url.startsWith("http://") ? "http" : "https",
      });
    }
  },
};
