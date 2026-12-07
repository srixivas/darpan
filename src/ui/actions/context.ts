import type { HistoryEntryDto, HistorySummaryDto, PausedItemDto, Surface } from "../../shared/dto";
import type { HttpRequest } from "../../shared/http";
import type { LlmSource } from "../components/llm-source";
import type { RepeaterTab } from "../state/repeater-store";
import type { ActionSurface } from "./types";

export type RequestCurlSource =
  | { readonly ok: true; readonly request: HttpRequest; readonly note?: string }
  | { readonly ok: false; readonly error: string };

export type CopyCurlOutcome =
  | { readonly kind: "copied"; readonly status: string }
  | { readonly kind: "fallback"; readonly text: string; readonly status: string }
  | { readonly kind: "error"; readonly message: string };

export type CopyActionCallbacks = {
  readonly includeSecrets?: boolean;
  readonly curlSource?: () => RequestCurlSource;
  readonly llmSource?: () => LlmSource;
  readonly onCopyCurlResult?: (outcome: CopyCurlOutcome) => void;
  readonly onOpenLlmDialog?: (source: Extract<LlmSource, { ok: true }>) => void;
  readonly onCopyLlmError?: (error: string) => void;
  /** Opens the export dialog on this History entry (the dialog also offers the filtered view). */
  readonly onOpenBundleDialog?: (selectedId: number) => void;
};

export type HistoryNavigationDeps = {
  readonly entries: readonly HistorySummaryDto[];
  readonly fetchEntry: (id: number) => Promise<HistoryEntryDto | null>;
  readonly selectHistoryEntry: (id: number) => void;
  readonly openTab: (tabId: string) => void;
};

export type HistoryDetailActionCtx = HistoryNavigationDeps &
  CopyActionCallbacks & {
    readonly surface: "history-detail";
    readonly entry: HistoryEntryDto;
  };

export type HistoryRowActionCtx = HistoryNavigationDeps &
  CopyActionCallbacks & {
    readonly surface: "history-row";
    readonly summary: HistorySummaryDto;
    readonly entry?: HistoryEntryDto;
  };

export type InterceptItemActionCtx = CopyActionCallbacks & {
  readonly surface: "intercept-item";
  readonly item: PausedItemDto;
  /** Current draft or loaded raw message; undefined while `intercept.getRaw` is still loading. */
  readonly raw?: string;
  readonly canAct: boolean;
  readonly interceptResponse: boolean;
  readonly responsesOff: boolean;
};

export type InterceptQueueActionCtx = {
  readonly surface: "intercept-queue";
  readonly totalCount: number;
  readonly allIds: () => readonly string[];
  readonly selectedIds: readonly string[];
  readonly matchingIds: readonly string[];
  readonly filterText: string;
};

export type RepeaterActionCtx = CopyActionCallbacks & {
  readonly surface: "repeater";
  readonly tab?: RepeaterTab;
  readonly sending: boolean;
  readonly online: boolean;
  readonly scheme: "http" | "https";
  readonly onOpenPasteCurl: () => void;
};

export type RepeaterTabActionCtx = {
  readonly surface: "repeater-tab";
  readonly tab: RepeaterTab;
  readonly sending?: boolean;
  readonly online?: boolean;
  readonly onRename?: (tab: RepeaterTab) => void;
};

export type PopupQueueActionCtx = {
  readonly surface: "popup-queue";
  readonly item: PausedItemDto;
  readonly canAct: boolean;
};

export type PopupRecentActionCtx = {
  readonly surface: "popup-recent";
  readonly summary: HistorySummaryDto;
};

export type HeaderActionCtx = {
  readonly surface: "header";
  readonly hostSurface: Surface;
};

export type ActionCtxBySurface = {
  "history-detail": HistoryDetailActionCtx;
  "history-row": HistoryRowActionCtx;
  "intercept-item": InterceptItemActionCtx;
  "intercept-queue": InterceptQueueActionCtx;
  repeater: RepeaterActionCtx;
  "repeater-tab": RepeaterTabActionCtx;
  "popup-queue": PopupQueueActionCtx;
  "popup-recent": PopupRecentActionCtx;
  header: HeaderActionCtx;
};

export type ActionCtx = ActionCtxBySurface[ActionSurface];

/** Resolves a full `HistoryEntryDto`, fetching asynchronously when a row entry is not loaded yet. */
export async function resolveHistoryEntry(
  ctx: HistoryDetailActionCtx | HistoryRowActionCtx,
): Promise<HistoryEntryDto | null> {
  if (ctx.surface === "history-detail") return ctx.entry;
  if (ctx.entry !== undefined) return ctx.entry;
  return ctx.fetchEntry(ctx.summary.id);
}
