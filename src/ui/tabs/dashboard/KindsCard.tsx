import type { KindStats } from "../../../shared/stats/kind-stats";
import { GQL_OPS, kindFacetQuery, type KindFacet } from "../../../shared/stats/kind-stats";
import type { KindKey } from "../../../shared/kind";
import { KIND_NAMES, kindToken } from "../../components/kind-pill";
import { compactCount } from "../../../shared/stats/format";
import { applyToHistory } from "../../state/dashboard-state";

function Segment({
  facet,
  count,
  name,
  children,
  testid,
}: {
  facet: KindFacet;
  count: number;
  name: string;
  children: preact.ComponentChildren;
  testid: string;
}) {
  const q = kindFacetQuery(facet);
  return (
    <button
      type="button"
      class="kinds-cell"
      data-testid={testid}
      title={`Filter History: ${q}`}
      aria-label={`${name}: ${count} requests. Filter History`}
      onClick={() => applyToHistory(q)}
    >
      {children}
    </button>
  );
}

/** Requests by kind (cumulative this session), the GraphQL operation split and mismatches; each segment filters History. */
export function KindsCard({ kinds }: { kinds: KindStats }) {
  const peak = Math.max(1, ...kinds.byKind.map((k) => k.count));
  const gqlTotal = kinds.gql.reduce((a, b) => a + b, 0);
  return (
    <section class="kinds-card" aria-label="Kinds" data-testid="dash-kinds">
      <h3>Kinds</h3>
      {kinds.byKind.length === 0 ? (
        <p class="muted">No data</p>
      ) : (
        <ul class="kinds-list">
          {kinds.byKind.map((it) => {
            const key = it.key as KindKey;
            const q = kindFacetQuery({ kind: "kind", key });
            return (
              <li key={key}>
                <button
                  type="button"
                  class="kinds-row"
                  data-testid={`kind-${key}`}
                  title={`Filter History: ${q}`}
                  aria-label={`${KIND_NAMES[key]}: ${it.count} requests. Filter History`}
                  onClick={() => applyToHistory(q)}
                >
                  <span class="bd-label">
                    <span class={`pill pill-${kindToken(key)}`}>{KIND_NAMES[key]}</span>
                  </span>
                  <span class="bd-bar" aria-hidden="true">
                    <span class="bd-fill" style={{ width: `${(it.count / peak) * 100}%` }} />
                  </span>
                  <span class="bd-n" data-testid="kind-count">
                    {it.count}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div class="kinds-extra" data-testid="kinds-graphql">
        <span>GraphQL ({gqlTotal}):</span>
        {GQL_OPS.map((op, i) => (
          <Segment
            key={op}
            facet={{ kind: "op", op }}
            count={kinds.gql[i] ?? 0}
            name={`GraphQL ${op}`}
            testid={`kind-op-${op}`}
          >
            {op} {compactCount(kinds.gql[i] ?? 0)}
          </Segment>
        ))}
        <Segment
          facet={{ kind: "mismatch" }}
          count={kinds.mismatch}
          name="Type mismatches"
          testid="kind-mismatch"
        >
          {"⚠"} mismatch {compactCount(kinds.mismatch)}
        </Segment>
      </div>
    </section>
  );
}
