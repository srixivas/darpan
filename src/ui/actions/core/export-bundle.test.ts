import { describe, expect, it, vi } from "vitest";
import type { HistoryDetailActionCtx, HistoryRowActionCtx } from "../context";
import { createActionRegistry } from "../registry";
import { registerCoreActions } from "./index";
import { EXPORT_BUNDLE_ACTION_ID, exportBundleAction } from "./export-bundle";

const base = {
  entries: [],
  fetchEntry: async () => null,
  selectHistoryEntry: () => undefined,
  openTab: () => undefined,
};

describe("exportBundleAction", () => {
  it("opens the dialog with the selected id from a row and from the detail", () => {
    const onOpenBundleDialog = vi.fn();
    const row = {
      ...base,
      surface: "history-row",
      summary: { id: 7 },
      onOpenBundleDialog,
    } as unknown as HistoryRowActionCtx;
    const detail = {
      ...base,
      surface: "history-detail",
      entry: { id: 9 },
      onOpenBundleDialog,
    } as unknown as HistoryDetailActionCtx;
    void exportBundleAction.run(row);
    void exportBundleAction.run(detail);
    expect(onOpenBundleDialog.mock.calls).toEqual([[7], [9]]);
  });

  it("is registered on both History surfaces so buttons, menus and the palette show it", () => {
    const reg = createActionRegistry();
    registerCoreActions(reg);
    for (const surface of ["history-detail", "history-row"] as const) {
      expect(reg.listActions(surface).map((a) => a.id)).toContain(EXPORT_BUNDLE_ACTION_ID);
    }
  });
});
