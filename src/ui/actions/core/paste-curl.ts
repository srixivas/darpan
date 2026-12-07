import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const PASTE_CURL_ACTION_ID = "repeater.pasteCurl";

export const pasteCurlAction: ActionDef = {
  id: PASTE_CURL_ACTION_ID,
  label: "Paste cURL",
  icon: "⎗",
  group: "Edit",
  priority: 10,
  surfaces: ["repeater"],
  testId: "repeater-paste-curl",
  enabled: (ctx) =>
    ctx.surface === "repeater" ? ENABLED : disabledBecause("Unavailable on this surface"),
  run: (ctx) => {
    if (ctx.surface === "repeater") {
      ctx.onOpenPasteCurl();
    }
  },
};
