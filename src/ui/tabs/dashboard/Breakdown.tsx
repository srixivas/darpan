import type { Counted } from "../../../shared/stats/types";
import { queryFor, type Facet } from "../../../shared/stats/to-query";
import { Pill } from "../../components/Pill";
import { applyToHistory } from "../../state/dashboard-state";

type Kind = "code" | "host" | "method" | "mime";

function Label({ kind, value }: { kind: Kind; value: string }) {
  if (value === "") return <span class="bd-text">(none)</span>;
  if (kind === "method") return <Pill kind="method" value={value} />;
  if (kind === "code") {
    return <Pill kind="status" value={{ state: "complete", status: Number(value) }} text={value} />;
  }
  if (kind === "mime") {
    return (
      <>
        <Pill kind="mime" value={value} />
        <span class="bd-text">{value}</span>
      </>
    );
  }
  return <span class="bd-text">{value}</span>;
}

export function Breakdown({
  kind,
  title,
  items,
}: {
  kind: Kind;
  title: string;
  items: readonly Counted[];
}) {
  const peak = Math.max(1, ...items.map((i) => i.count));
  return (
    <section class="breakdown" aria-label={title} data-testid={`bd-${kind}`}>
      <h3>{title}</h3>
      {items.length === 0 ? (
        <p class="muted">No data</p>
      ) : (
        <ul>
          {items.map((it) => {
            const q = queryFor({ kind, value: it.key } as Facet);
            const inner = (
              <>
                <span class="bd-label">
                  <Label kind={kind} value={it.key} />
                </span>
                <span class="bd-bar" aria-hidden="true">
                  <span class="bd-fill" style={{ width: `${(it.count / peak) * 100}%` }} />
                </span>
                <span class="bd-n" data-testid="bd-count">
                  {it.count}
                </span>
              </>
            );
            return (
              <li key={it.key}>
                {q === null ? (
                  <div class="bd-row">{inner}</div>
                ) : (
                  <button
                    type="button"
                    class="bd-row"
                    data-testid={`bd-${kind}-${it.key}`}
                    title={`Filter History: ${q}`}
                    onClick={() => applyToHistory(q)}
                  >
                    {inner}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
