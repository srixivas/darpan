import { ENABLED, type ActionDef } from "../types";

export const EXPORT_BUNDLE_ACTION_ID = "export.bundle";

/** Opens the export dialog; the file is built there from redacted data only. Read-only. */
export const exportBundleAction: ActionDef = {
  id: EXPORT_BUNDLE_ACTION_ID,
  label: "Export bundle",
  description: "Export a redacted bundle for a local AI agent",
  icon: "⇩",
  group: "Copy",
  priority: 30,
  surfaces: ["history-detail", "history-row"],
  variant: "ai",
  testId: "export-bundle-button",
  enabled: () => ENABLED,
  run: (ctx) => {
    if (ctx.surface === "history-detail") ctx.onOpenBundleDialog?.(ctx.entry.id);
    else if (ctx.surface === "history-row") ctx.onOpenBundleDialog?.(ctx.summary.id);
  },
};
