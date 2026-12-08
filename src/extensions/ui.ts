import type { ComponentChildren } from "preact";
import { aiAssistPlugin } from "../../plugins/ai-assist";
import type { HistoryEntryDto, HistorySummaryDto } from "../shared/dto";
import type { ActionCtx } from "../ui/actions/context";
import type {
  ActionEnabledResult,
  ActionGroup,
  ActionSurface,
  ShortcutSpec,
} from "../ui/actions/types";

export type { ActionCtx, ActionEnabledResult, ActionGroup, ActionSurface, ShortcutSpec };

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

export type PluginActionDef = {
  readonly id: string;
  readonly label: string | ((ctx: ActionCtx) => string);
  readonly description?: string | ((ctx: ActionCtx) => string);
  readonly icon?: string;
  /** Defaults to `"Inspect"` when omitted. */
  readonly group?: ActionGroup;
  readonly priority?: number;
  readonly shortcut?: ShortcutSpec;
  readonly surfaces: readonly ActionSurface[];
  readonly primary?: boolean;
  readonly danger?: boolean;
  readonly secondary?: boolean;
  readonly testId?: string;
  readonly enabled?: (ctx: ActionCtx) => ActionEnabledResult;
  readonly run: (ctx: ActionCtx) => void | Promise<void>;
};

export interface DarpanUiPlugin {
  readonly id: string;
  readonly name: string;
  readonly tabs?: readonly UiPluginTab[];
  readonly actions?: readonly PluginActionDef[] | (() => readonly PluginActionDef[]);
  renderHistoryDetailActions?: (ctx: HistoryUiPluginContext) => ComponentChildren;
}

/**
 * Public UI plugin registry. The open-source build registers only the opt-in AI assist plugin,
 * which is off until the user turns it on; the hygiene check enforces exactly this list.
 */
export const UI_PLUGINS: readonly DarpanUiPlugin[] = [aiAssistPlugin];
