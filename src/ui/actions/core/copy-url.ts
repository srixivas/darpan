import { copyText } from "../../components/clipboard";
import type { ActionCtx } from "../context";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const COPY_URL_ACTION_ID = "copy.url";

function urlOf(ctx: ActionCtx): string | undefined {
  switch (ctx.surface) {
    case "history-row":
    case "popup-recent":
      return ctx.summary.url;
    case "history-detail":
      return ctx.entry.request.url;
    case "intercept-item":
      return ctx.item.url;
    default:
      return undefined;
  }
}

export const copyUrlAction: ActionDef = {
  id: COPY_URL_ACTION_ID,
  label: "Copy URL",
  icon: "🔗",
  group: "Copy",
  priority: 30,
  surfaces: ["history-detail", "history-row", "intercept-item", "popup-recent"],
  testId: "copy-url-button",
  enabled: (ctx) => {
    const url = urlOf(ctx);
    return url ? ENABLED : disabledBecause("No URL available");
  },
  run: async (ctx) => {
    const url = urlOf(ctx);
    if (url) await copyText(url);
  },
};
