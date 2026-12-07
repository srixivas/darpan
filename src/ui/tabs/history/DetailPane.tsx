import { UI_PLUGINS } from "@darpan-extensions-ui";
import { useMemo } from "preact/hooks";
import type { HistoryEntryDto } from "../../../shared/dto";
import {
  COPY_CURL_ACTION_ID,
  COPY_URL_ACTION_ID,
  LOAD_BODY_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  loadBodyAction,
  type HistoryDetailActionCtx,
} from "../../actions";
import { ActionBar } from "../../components/ActionBar";
import { ActionButton } from "../../components/ActionButton";
import { ActionMenu } from "../../components/ActionMenu";
import { AuthLine } from "../../components/AuthLine";
import { InitiatorLine } from "../../components/InitiatorLine";
import { KindLine } from "../../components/KindLine";
import { LongUrl } from "../../components/LongUrl";
import { MessagePane } from "../../components/MessagePane";
import { useContextMenu } from "../../components/use-context-menu";
import { useCopyActions } from "../../components/use-copy-actions";
import { buildMessageView } from "../../format/message-view";
import { fetchEntry, history as historyStore } from "../../state/bg-client";
import {
  credentialValueFilter,
  filterInput,
  findCredentialInHistory,
} from "../../state/history-filter";
import { drawerRequested, selectedHistoryId } from "../../state/history-select";
import { historySummaries } from "../../state/history-store";
import { openPluginTab, openSection } from "../../state/nav";

function selectHistoryEntryFromAction(id: number): void {
  openSection("History");
  selectedHistoryId.value = id;
  drawerRequested.value = true;
}

/** The button for a body that is only fetched when asked for; none when nothing can be loaded. */
function loadAction(ctx: HistoryDetailActionCtx) {
  if (!loadBodyAction.enabled(ctx).ok) return undefined;
  return <ActionButton actionId={LOAD_BODY_ACTION_ID} ctx={ctx} />;
}

export function DetailPane({
  entry,
  hiddenByFilter = false,
}: {
  entry: HistoryEntryDto | null | undefined;
  /** The selected request exists but the History filter hides it. */
  hiddenByFilter?: boolean;
}) {
  const copy = useCopyActions(entry?.id ?? -1);
  const detailMenu = useContextMenu<null>();
  const request = useMemo(
    () =>
      entry
        ? buildMessageView({
            kind: "request",
            message: entry.request,
            bodyIncomplete: entry.flags.requestBodyIncomplete,
          })
        : null,
    [entry],
  );
  const response = useMemo(
    () =>
      entry?.response ? buildMessageView({ kind: "response", message: entry.response }) : null,
    [entry],
  );
  if (hiddenByFilter) {
    return (
      <div class="detail-empty" data-testid="detail-hidden" role="status" aria-live="polite">
        The selected request is hidden by the filter.{" "}
        <button
          type="button"
          onClick={() => {
            filterInput.value = "";
            credentialValueFilter.value = null;
          }}
        >
          Clear filter
        </button>
      </div>
    );
  }
  if (entry === undefined) return <div class="detail-empty">Select a request</div>;
  if (entry === null) return <div class="detail-empty">Entry is no longer available</div>;

  const entries = historySummaries(historyStore.value);
  const detailCtx: HistoryDetailActionCtx = {
    surface: "history-detail",
    entry,
    entries,
    fetchEntry,
    selectHistoryEntry: selectHistoryEntryFromAction,
    openTab: openPluginTab,
    ...copy.callbacks,
  };
  const legacyPluginActions = UI_PLUGINS.map((plugin) =>
    plugin.renderHistoryDetailActions?.({
      entry,
      entries,
      fetchEntry,
      selectHistoryEntry: selectHistoryEntryFromAction,
      openTab: openPluginTab,
    }),
  ).filter((node) => node !== undefined && node !== null && node !== false);

  return (
    <div
      class="detail"
      onContextMenu={(e) => detailMenu.handleContextMenu(null, e)}
      onKeyDown={(e) => detailMenu.handleKeyDown(null, e)}
    >
      <div class="detail-bar">
        <LongUrl key={entry.id} url={entry.request.url} testId="detail-url" />
        <ActionBar
          surface="history-detail"
          ctx={detailCtx}
          ariaLabel="Request actions"
          testId="history-detail-actions"
          excludeIds={[LOAD_BODY_ACTION_ID, COPY_URL_ACTION_ID]}
          pinnedIds={[SEND_TO_REPEATER_ACTION_ID, COPY_CURL_ACTION_ID]}
          groupExtras={{
            Copy: copy.controls,
            ...(legacyPluginActions.length > 0 ? { Inspect: legacyPluginActions } : {}),
          }}
        />
        {copy.modals}
      </div>
      <AuthLine request={entry.request} />
      <KindLine request={entry.request} response={entry.response} />
      <InitiatorLine key={entry.id} initiator={entry.initiator} />
      {request && (
        <MessagePane
          key={`${entry.id}-request`}
          title="Request"
          kind="request"
          testId="detail-request"
          view={request}
          onFindInHistory={findCredentialInHistory}
        />
      )}
      {response ? (
        <MessagePane
          key={`${entry.id}-response`}
          title="Response"
          kind="response"
          testId="detail-response"
          view={response}
          onFindInHistory={findCredentialInHistory}
          actions={loadAction(detailCtx)}
        />
      ) : (
        <div class="detail-empty" data-testid="detail-response">
          {entry.state === "failed"
            ? `Failed: ${entry.error ?? "unknown error"}`
            : "No response yet"}
        </div>
      )}
      {detailMenu.menu && (
        <ActionMenu
          surface="history-detail"
          ctx={detailCtx}
          anchor={detailMenu.menu.anchor}
          ariaLabel="Request detail actions"
          testId="history-detail-context-menu"
          excludeIds={[LOAD_BODY_ACTION_ID]}
          returnFocusTo={detailMenu.menu.origin}
          onClose={detailMenu.close}
        />
      )}
    </div>
  );
}
