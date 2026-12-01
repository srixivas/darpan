import type { HistorySummaryDto } from "../../../shared/dto";
import { ROW_HEIGHT } from "../../components/VirtualTable";
import { formatBytes, formatDuration, formatTime, splitUrl, statusClass } from "./columns";

const BADGES: Record<string, string> = {
  iframe: "iframe",
  worker: "worker",
  service_worker: "SW",
};

type Props = { entry: HistorySummaryDto; top: number; selected: boolean; onSelect: () => void };

export function HistoryRow({ entry: e, top, selected, onSelect }: Props) {
  const { host, path } = splitUrl(e.url);
  const cls = statusClass(e);
  const badge = BADGES[e.contextType];
  return (
    <div
      class={selected ? "hrow selected" : "hrow"}
      role="row"
      aria-selected={selected}
      data-testid="history-row"
      data-id={e.id}
      style={{ top: `${top}px`, height: `${ROW_HEIGHT}px` }}
      onClick={onSelect}
    >
      <span class="c-id">{e.id}</span>
      <span class="c-method">{e.method}</span>
      <span class="c-host" title={host}>
        {host}
      </span>
      <span class="c-path" title={e.url}>
        {badge && <span class="badge">{badge}</span>}
        {path}
      </span>
      <span class={`c-status ${cls}`} title={e.error}>
        {e.state === "failed" ? (e.error ?? "failed") : (e.status ?? "…")}
      </span>
      <span class="c-len">{formatBytes(e.responseBytes ?? e.encodedBytes)}</span>
      <span class="c-mime">{e.mimeType ?? ""}</span>
      <span class="c-time">{formatTime(e.startedAt)}</span>
      <span class="c-dur">{formatDuration(e.durationMs)}</span>
    </div>
  );
}

export function HistoryHeader() {
  return (
    <div class="hrow hhead" role="row">
      <span class="c-id">#</span>
      <span class="c-method">Method</span>
      <span class="c-host">Host</span>
      <span class="c-path">Path</span>
      <span class="c-status">Status</span>
      <span class="c-len">Length</span>
      <span class="c-mime">MIME</span>
      <span class="c-time">Time</span>
      <span class="c-dur">Duration</span>
    </div>
  );
}
