import { sendActive } from "../../state/repeater-store";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const REPEATER_SEND_ACTION_ID = "repeater.send";

export const repeaterSendAction: ActionDef = {
  id: REPEATER_SEND_ACTION_ID,
  label: (ctx) => (ctx.surface === "repeater" && ctx.sending ? "Sending…" : "Send"),
  description: "Send request",
  icon: "▶",
  group: "Send",
  priority: 10,
  shortcut: "Mod+Enter",
  surfaces: ["repeater"],
  primary: true,
  testId: "repeater-send",
  enabled: (ctx) => {
    if (ctx.surface !== "repeater" || !ctx.tab) {
      return disabledBecause("No active Repeater tab");
    }
    if (!ctx.online) {
      return disabledBecause("Disconnected from background");
    }
    if (ctx.sending) {
      return disabledBecause("Request is currently sending");
    }
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "repeater") {
      sendActive();
    }
  },
};
