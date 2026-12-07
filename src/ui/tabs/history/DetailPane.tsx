import { UI_PLUGINS } from "@darpan-extensions-ui";
import { useMemo } from "preact/hooks";
import type { HistoryEntryDto } from "../../../shared/dto";
import {
  LOAD_BODY_ACTION_ID,
  SEND_TO_REPEATER_ACTION_ID,
  listActions,
  loadBodyAction,
  type HistoryDetailActionCtx,
} from "../../actions";
import { ActionButton } from "../../components/ActionButton";
import { AuthLine } from "../../components/AuthLine";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import { CopyForLlm } from "../../components/CopyForLlm";
import { InitiatorLine } from "../../components/InitiatorLine";
import { KindLine } from "../../components/KindLine";
import { LongUrl } from "../../components/LongUrl";
import { MessagePane } from "../../components/MessagePane";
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
  };
  const pluginActions = listActions("history-detail").filter((a) => !a.core);

  return (
    <div class="detail">
      <div class="detail-bar">
        <LongUrl key={entry.id} url={entry.request.url} testId="detail-url" />
        {UI_PLUGINS.map((plugin) =>
          plugin.renderHistoryDetailActions?.({
            entry,
            entries,
            fetchEntry,
            selectHistoryEntry: selectHistoryEntryFromAction,
            openTab: openPluginTab,
          }),
        )}
        {pluginActions.map((a) => (
          <ActionButton key={a.id} actionId={a.id} ctx={detailCtx} />
        ))}
        <CopyCurlButton key={entry.id} ctx={detailCtx} />
        <CopyForLlm key={`llm-${entry.id}`} ctx={detailCtx} />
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
          actions={<ActionButton actionId={SEND_TO_REPEATER_ACTION_ID} ctx={detailCtx} plain />}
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
    </div>
  );
}
