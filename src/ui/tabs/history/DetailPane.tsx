import { useMemo } from "preact/hooks";
import type { HistoryEntryDto } from "../../../shared/dto";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import { MessagePane } from "../../components/MessagePane";
import { filterInput } from "../../state/history-filter";
import { buildMessageView } from "../../format/message-view";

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
        <button type="button" onClick={() => (filterInput.value = "")}>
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
        <span class="detail-url" data-testid="detail-url">
          {entry.request.url}
        </span>
        <CopyCurlButton source={() => ({ ok: true, request: entry.request })} />
      </div>
      {request && (
        <MessagePane
          key={`${entry.id}-request`}
          title="Request"
          testId="detail-request"
          view={request}
        />
      )}
      {response ? (
        <MessagePane
          key={`${entry.id}-response`}
          title="Response"
          testId="detail-response"
          view={response}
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
