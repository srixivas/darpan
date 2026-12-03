import { useEffect } from "preact/hooks";
import {
  RANGES,
  followFilter,
  range,
  startDashboard,
  view,
  type Range,
} from "../../state/dashboard-state";
import { filterInput } from "../../state/history-filter";
import { ClassPatterns } from "./classes";
import { AuthCard } from "./AuthCard";
import { KindsCard } from "./KindsCard";
import { Breakdown } from "./Breakdown";
import { ClassLegend, RateChart } from "./RateChart";
import { SummaryCards } from "./SummaryCards";

export function DashboardTab() {
  useEffect(() => startDashboard(), []);
  const v = view.value;
  const q = filterInput.value.trim();
  return (
    <section class="dash" aria-label="Dashboard" data-testid="dashboard">
      <ClassPatterns />
      <div class="dash-bar">
        <div class="seg-group" role="group" aria-label="Time range">
          {RANGES.map((r: Range) => (
            <button
              key={r}
              type="button"
              class={range.value === r ? "tab active" : "tab"}
              aria-pressed={range.value === r}
              data-testid={`range-${r}`}
              onClick={() => (range.value = r)}
            >
              {r} min
            </button>
          ))}
        </div>
        <label class="follow">
          <input
            type="checkbox"
            checked={followFilter.value}
            data-testid="follow-filter"
            onChange={(e) => (followFilter.value = e.currentTarget.checked)}
          />
          Follow filter
          {followFilter.value && (
            <code data-testid="follow-query">{q === "" ? "no filter set" : q}</code>
          )}
        </label>
      </div>
      {v === null ? null : (
        <>
          {v.stats.total === 0 && (
            <p class="muted" data-testid="dash-empty">
              {followFilter.value
                ? "No requests match the History filter."
                : "No requests yet. Attach to a tab and use it."}
            </p>
          )}
          <SummaryCards stats={v.stats} now={v.now} />
          <RateChart bins={v.bins} minutes={range.value} />
          <ClassLegend byClass={v.stats.byClass} />
          <AuthCard auth={v.stats.auth} />
          <KindsCard kinds={v.stats.kinds} />
          <div class="breakdowns">
            <Breakdown
              kind="code"
              title={`Status codes, last ${v.stats.window} requests`}
              items={v.stats.codes}
            />
            <Breakdown
              kind="host"
              title={`Hosts, last ${v.stats.window} requests`}
              items={v.stats.hosts}
            />
            <Breakdown
              kind="method"
              title={`Methods, last ${v.stats.window} requests`}
              items={v.stats.methods}
            />
            <Breakdown
              kind="mime"
              title={`MIME types, last ${v.stats.window} requests`}
              items={v.stats.mimes}
            />
          </div>
        </>
      )}
    </section>
  );
}
