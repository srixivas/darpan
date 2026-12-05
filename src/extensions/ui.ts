import type { ComponentChildren } from "preact";
import type { HistoryEntryDto, HistorySummaryDto } from "../shared/dto";

export const UI_PLUGIN_API_VERSION = 1;

export type HistoryUiPluginContext = {
  entry: HistoryEntryDto;
  entries: readonly HistorySummaryDto[];
  fetchEntry: (id: number) => Promise<HistoryEntryDto | null>;
  selectHistoryEntry: (id: number) => void;
  openTab: (tabId: string) => void;
};

export type UiPluginTabContext = {
  entries: readonly HistorySummaryDto[];
  fetchEntry: (id: number) => Promise<HistoryEntryDto | null>;
  selectHistoryEntry: (id: number) => void;
};

export type UiPluginTab = {
  readonly id: string;
  readonly label: string;
  readonly render: (ctx: UiPluginTabContext) => ComponentChildren;
};

export interface DarpanUiPlugin {
  readonly id: string;
  readonly name: string;
  readonly tabs?: readonly UiPluginTab[];
  renderHistoryDetailActions?: (ctx: HistoryUiPluginContext) => ComponentChildren;
}

/**
 * Public UI plugin registry — intentionally empty in the open-source repository.
 * Custom builds register UI plugins here.
 */
export const UI_PLUGINS: readonly DarpanUiPlugin[] = [];
