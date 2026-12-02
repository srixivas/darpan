import { agoText, compactCount, latencyText, rateText } from "../../../shared/stats/format";
import type { StatsSnapshot } from "../../../shared/stats/types";

function Card({
  id,
  label,
  value,
  note,
  warn,
  title,
}: {
  id: string;
  label: string;
  value: string;
  note?: preact.ComponentChildren;
  warn?: boolean;
  title?: string;
}) {
  return (
    <div class={warn ? "card card-warn" : "card"} data-testid={`card-${id}`} title={title}>
      <span class="card-label">{label}</span>
      <strong class="card-value" data-testid={`card-${id}-value`}>
        {value}
      </strong>
      {note !== undefined && <span class="card-note">{note}</span>}
    </div>
  );
}

export function SummaryCards({ stats, now }: { stats: StatsSnapshot; now: number }) {
  const last = stats.last429At;
  return (
    <div class="cards" role="group" aria-label="Summary">
      <Card
        id="total"
        label="Requests"
        value={compactCount(stats.total)}
        title={String(stats.total)}
      />
      <Card id="rate" label="Per second" value={rateText(stats.rate)} note="last 5 s" />
      <Card id="errors" label="Errors" value={compactCount(stats.errors)} note="4xx, 5xx, failed" />
      <Card
        id="429"
        label="429 Too Many"
        value={compactCount(stats.count429)}
        warn={stats.count429 > 0}
        note={
          last === null ? (
            <span data-testid="last-429">no 429 yet</span>
          ) : (
            <span data-testid="last-429">
              last{" "}
              <time dateTime={new Date(last).toISOString()}>
                {new Date(last).toLocaleTimeString([], { hour12: false })}
              </time>{" "}
              ({agoText(last, now)})
            </span>
          )
        }
      />
      <Card id="5xx" label="5xx" value={compactCount(stats.status5xx)} warn={stats.status5xx > 0} />
      <Card
        id="latency"
        label="Latency p50 / p95"
        value={`${latencyText(stats.p50)} / ${latencyText(stats.p95)}`}
        note="approximate"
      />
    </div>
  );
}
