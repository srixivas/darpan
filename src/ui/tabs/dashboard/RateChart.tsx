import { STATUS_CLASSES, type StatusClass, type TimeBin } from "../../../shared/stats/types";
import { queryFor } from "../../../shared/stats/to-query";
import { applyToHistory } from "../../state/dashboard-state";
import { useWidth } from "../../state/use-width";
import { CLASS_STYLE } from "./classes";

const H = 120;
const FALLBACK_W = 240;

const total = (b: TimeBin): number => b.counts.reduce((a, c) => a + c, 0);
const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour12: false });

function Swatch({ cls }: { cls: StatusClass }) {
  const s = CLASS_STYLE[cls];
  return (
    <svg class="swatch" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <rect width="14" height="14" fill={`var(${s.token})`} />
      {s.pattern && <rect width="14" height="14" fill={`url(#${s.pattern})`} />}
    </svg>
  );
}

/** One button per class: the legend and the keyboard route to filtering by class. */
export function ClassLegend({ byClass }: { byClass: readonly number[] }) {
  return (
    <ul class="legend" aria-label="Status classes">
      {STATUS_CLASSES.map((cls, i) => {
        const q = queryFor({ kind: "class", value: cls });
        const body = (
          <>
            <Swatch cls={cls} />
            <span>{CLASS_STYLE[cls].label}</span>
            <strong data-testid={`class-count-${cls}`}>{byClass[i] ?? 0}</strong>
          </>
        );
        return (
          <li key={cls}>
            {q === null ? (
              <span class="legend-item">{body}</span>
            ) : (
              <button
                type="button"
                class="legend-item"
                data-testid={`legend-${cls}`}
                title={`Filter History: ${q}`}
                onClick={() => applyToHistory(q)}
              >
                {body}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function RateChart({ bins, minutes }: { bins: readonly TimeBin[]; minutes: number }) {
  const peak = Math.max(1, ...bins.map(total));
  const binSeconds =
    bins.length > 1
      ? Math.round(((bins[1] as TimeBin).start - (bins[0] as TimeBin).start) / 1000)
      : 1;
  const sum = bins.reduce((a, b) => a + total(b), 0);
  const [box, measured] = useWidth<HTMLDivElement>();
  const W = measured > 0 ? measured : FALLBACK_W;
  const bw = W / Math.max(1, bins.length);
  const summary = `Requests per ${binSeconds} seconds over the last ${minutes} minutes, stacked by status class: ${sum} requests, busiest bin ${peak}.`;
  return (
    <figure class="chart" data-testid="rate-chart">
      <figcaption id="rate-title">Request rate by status class</figcaption>
      <div ref={box}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          role="group"
          aria-labelledby="rate-title rate-desc"
          data-testid="rate-svg"
        >
          <title id="rate-desc">{summary}</title>
          {bins.map((b, i) => {
            let y = H;
            return STATUS_CLASSES.map((cls, c) => {
              const n = b.counts[c] ?? 0;
              if (n === 0) return null;
              const h = (n / peak) * (H - 2);
              y -= h;
              const q = queryFor({ kind: "class", value: cls });
              const style = CLASS_STYLE[cls];
              const props = {
                x: i * bw + 0.3,
                y,
                width: Math.max(0.5, bw - 0.6),
                height: h,
              };
              const label = `${style.label}: ${n} requests`;
              return (
                <g
                  key={`${i}-${cls}`}
                  class={q === null ? "seg" : "seg seg-click"}
                  data-testid={`seg-${cls}`}
                  data-count={n}
                  {...(q === null
                    ? {}
                    : {
                        role: "button",
                        tabindex: 0,
                        "aria-label": `${label}, filter History`,
                        onClick: () => applyToHistory(q),
                        onKeyDown: (e: KeyboardEvent) => {
                          if (e.key !== "Enter" && e.key !== " ") return;
                          e.preventDefault();
                          applyToHistory(q);
                        },
                      })}
                >
                  <title>{`${style.label}: ${n} at ${clock(b.start)}`}</title>
                  <rect {...props} fill={`var(${style.token})`} />
                  {style.pattern && (
                    <rect {...props} data-testid={undefined} fill={`url(#${style.pattern})`} />
                  )}
                </g>
              );
            });
          })}
        </svg>
      </div>
      <div class="axis" aria-hidden="true">
        <span>{minutes} min ago</span>
        <span>
          peak {peak} / {binSeconds}s
        </span>
        <span>now</span>
      </div>
      <details class="data-table">
        <summary>Data table</summary>
        <table>
          <caption>Requests per {binSeconds} seconds, newest last; empty bins omitted</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              {STATUS_CLASSES.map((c) => (
                <th scope="col" key={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bins
              .filter((b) => total(b) > 0)
              .map((b) => (
                <tr key={b.start}>
                  <th scope="row">{clock(b.start)}</th>
                  {b.counts.map((n, c) => (
                    <td key={c}>{n}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
