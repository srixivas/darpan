import { UI_PLUGINS } from "@darpan-extensions-ui";
import { useMemo } from "preact/hooks";
import { onDemandBody } from "../../../shared/lazy-body";
import type { HistoryEntryDto } from "../../../shared/dto";
import { AuthLine } from "../../components/AuthLine";
import { InitiatorLine } from "../../components/InitiatorLine";
import { KindLine } from "../../components/KindLine";
import { CopyForLlm } from "../../components/CopyForLlm";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import type { LlmSource } from "../../components/llm-source";
import { LongUrl } from "../../components/LongUrl";
import { MessagePane } from "../../components/MessagePane";
import { fetchEntry, history as historyStore, send } from "../../state/bg-client";
import { historySummaries } from "../../state/history-store";
import {
  credentialValueFilter,
  filterInput,
  findCredentialInHistory,
} from "../../state/history-filter";
import { drawerRequested, selectedHistoryId } from "../../state/history-select";
import { openPluginTab, openSection } from "../../state/nav";
import { buildMessageView } from "../../format/message-view";
import { sendEntryToRepeater } from "../../state/send-entry";
import { mac } from "../intercept/intercept-keys";
import { ariaShortcut, shortcutLabel } from "../intercept/shortcut";

function entryLlmSource(entry: HistoryEntryDto): LlmSource {
  return {
    ok: true,
    exchanges: [
      {
        request: entry.request,
        ...(entry.response ? { response: entry.response } : {}),
        ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
        ...(entry.error === undefined ? {} : { error: entry.error }),
        ...(entry.tabTitle === undefined ? {} : { tabTitle: entry.tabTitle }),
      },
    ],
  };
}

/** The button for a body that is only fetched when asked for; none when nothing can be loaded. */
function loadAction(entry: HistoryEntryDto) {
  const onDemand = onDemandBody(entry.response?.body?.unavailable);
  if (!onDemand || (onDemand.kind === "large" && !onDemand.loadable)) return undefined;
  return (
    <button
      type="button"
      data-testid="load-body"
      onClick={() => send({ type: "history.loadBody", id: entry.id })}
    >
      {onDemand.kind === "unknown" ? "Load body (size unknown)" : "Load anyway"}
    </button>
  );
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
  return (
    <div class="detail">
      <div class="detail-bar">
        <LongUrl key={entry.id} url={entry.request.url} testId="detail-url" />
        {UI_PLUGINS.map((plugin) =>
          plugin.renderHistoryDetailActions?.({
            entry,
            entries: historySummaries(historyStore.value),
            fetchEntry,
            selectHistoryEntry: (id) => {
              openSection("History");
              selectedHistoryId.value = id;
              drawerRequested.value = true;
            },
            openTab: openPluginTab,
          }),
        )}
        <CopyCurlButton key={entry.id} source={() => ({ ok: true, request: entry.request })} />
        <CopyForLlm key={`llm-${entry.id}`} source={() => entryLlmSource(entry)} />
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
          actions={
            <button
              type="button"
              data-testid="send-to-repeater"
              title={`Send to Repeater (${shortcutLabel("sendToRepeater", mac)})`}
              aria-keyshortcuts={ariaShortcut("sendToRepeater", mac)}
              onClick={() => sendEntryToRepeater(entry)}
            >
              Send to Repeater <kbd>{shortcutLabel("sendToRepeater", mac)}</kbd>
            </button>
          }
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
          actions={loadAction(entry)}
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
