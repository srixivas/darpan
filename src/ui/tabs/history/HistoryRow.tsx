import type { AuthResult } from "../../../shared/auth";
import type { HistorySummaryDto } from "../../../shared/dto";
import { ROW_HEIGHT } from "../../components/VirtualTable";
import { Pill } from "../../components/Pill";
import { formatBytes, formatDuration, formatTime, splitUrl } from "./columns";

/** Rows from before classification existed read as carrying no credentials. */
const UNKNOWN_AUTH: AuthResult = { state: "unauthn", signals: [] };

const BADGES: Record<string, string> = {
  iframe: "iframe",
  worker: "worker",
  service_worker: "SW",
};

/** Tooltip text; the epoch tells apart two attaches to a reused tab id. */
function tabLabel(e: HistorySummaryDto): string {
  if (e.tabId === undefined) return "";
  const attach = e.tabEpoch === undefined ? "" : ` (attach ${e.tabEpoch})`;
  return `Tab ${e.tabId}${attach}${e.tabTitle ? `, page title when the request was made: ${e.tabTitle}` : ""}`;
}

type Props = {
  index: number;
  entry: HistorySummaryDto;
  top: number;
  selected: boolean;
  onSelect: () => void;
  onContextMenu?: (e: MouseEvent) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
};

export function HistoryRow({
  index,
  entry: e,
  top,
  selected,
  onSelect,
  onContextMenu,
  onKeyDown,
}: Props) {
  const { host, path } = splitUrl(e.url);
  const badge = BADGES[e.contextType];
  const cellTabIndex = selected ? 0 : -1;
  return (
    <div
      class={selected ? "hrow selected" : "hrow"}
      role="row"
      aria-selected={selected}
      aria-description={e.url}
      aria-rowindex={index + 2}
      data-testid="history-row"
      data-id={e.id}
      style={{ top: `${top}px`, height: `${ROW_HEIGHT}px` }}
      onClick={onSelect}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
    >
      <span role="gridcell" class="c-id">
        {e.id}
      </span>
      <span role="gridcell" class="c-method" title={e.method} tabIndex={cellTabIndex}>
        <Pill kind="method" value={e.method} />
      </span>
      <span role="gridcell" class="c-host" title={host} tabIndex={cellTabIndex}>
        {host}
      </span>
      <span role="gridcell" class="c-path" title={e.url} tabIndex={cellTabIndex}>
        {badge && <span class="badge">{badge}</span>}
        {e.flags.intercepted && (
          <span
            class="mark"
            role="img"
            aria-label="Paused by intercept"
            title="Paused by intercept"
            data-testid="mark-intercepted"
          >
            ⏸
          </span>
        )}
        {e.flags.edited && (
          <span
            class="mark"
            role="img"
            aria-label="Request edited"
            title="Request edited"
            data-testid="mark-edited"
          >
            ✎
          </span>
        )}
        {e.flags.responseEdited && (
          <span
            class="mark"
            role="img"
            aria-label="Response edited"
            title="Response edited"
            data-testid="mark-response-edited"
          >
            ✎ᴿ
          </span>
        )}
        {path}
      </span>
      <span role="gridcell" class="c-status" title={e.error} tabIndex={cellTabIndex}>
        <Pill
          kind="status"
          value={e}
          text={e.state === "failed" ? (e.error ?? "failed") : (e.status ?? "…")}
        />
      </span>
      <span role="gridcell" class="c-auth" tabIndex={cellTabIndex}>
        <Pill kind="auth" value={e.auth ?? UNKNOWN_AUTH} />
      </span>
      <span role="gridcell" class="c-kind" tabIndex={cellTabIndex}>
        {e.kind && <Pill kind="kind" value={e.kind} />}
        {e.kind?.mismatch && <Pill kind="mismatch" value={e.kind.mismatch} />}
      </span>
      <span role="gridcell" class="c-tab" title={tabLabel(e)}>
        {e.tabId !== undefined && `${e.tabId}${e.tabTitle ? ` ${e.tabTitle}` : ""}`}
      </span>
      <span role="gridcell" class="c-len">
        {formatBytes(e.responseBytes ?? e.encodedBytes)}
      </span>
      <span role="gridcell" class="c-mime" title={e.mimeType}>
        <Pill kind="mime" value={e.mimeType} />
      </span>
      <span role="gridcell" class="c-time">
        {formatTime(e.startedAt)}
      </span>
      <span role="gridcell" class="c-dur">
        {formatDuration(e.durationMs)}
      </span>
    </div>
  );
}

export function HistoryHeader() {
  return (
    <div class="hrow hhead" role="row" aria-rowindex={1}>
      <span role="columnheader" class="c-id">
        #
      </span>
      <span role="columnheader" class="c-method">
        Method
      </span>
      <span role="columnheader" class="c-host">
        Host
      </span>
      <span role="columnheader" class="c-path">
        Path
      </span>
      <span role="columnheader" class="c-status">
        Status
      </span>
      <span role="columnheader" class="c-auth">
        Auth
      </span>
      <span role="columnheader" class="c-kind">
        Kind
      </span>
      <span role="columnheader" class="c-tab">
        Tab
      </span>
      <span role="columnheader" class="c-len">
        Length
      </span>
      <span role="columnheader" class="c-mime">
        MIME
      </span>
      <span role="columnheader" class="c-time">
        Time
      </span>
      <span role="columnheader" class="c-dur">
        Duration
      </span>
    </div>
  );
}
