import type { KindStats } from "../../../shared/stats/kind-stats";
import { GQL_BUCKETS, kindFacetQuery, type KindFacet } from "../../../shared/stats/kind-stats";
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

const SESSION_NOTE =
  "Session totals. The History filter shows only the most recent rows, so it can list fewer.";

function KindList({
  title,
  noun,
  items,
  testid,
}: {
  title: string;
  noun: string;
  items: KindStats["reqKinds"];
  testid: string;
}) {
  const peak = Math.max(1, ...items.map((k) => k.count));
  return (
    <section aria-label={title} data-testid={testid}>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p class="muted">No data</p>
      ) : (
        <ul class="kinds-list">
          {items.map((it) => {
            const key = it.key as KindKey;
            const q = kindFacetQuery({ kind: "kind", key });
            return (
              <li key={key}>
                <button
                  type="button"
                  class="kinds-row"
                  data-testid={`${testid}-${key}`}
                  title={`Filter History: ${q}. ${SESSION_NOTE}`}
                  aria-label={`${KIND_NAMES[key]}: ${it.count} ${noun}. Filter History`}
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
    </section>
  );
}

/** Session counts of request kinds and response types, the GraphQL operation split and mismatches; each segment filters History. */
export function KindsCard({ kinds }: { kinds: KindStats }) {
  const gqlTotal = kinds.gql.reduce((a, b) => a + b, 0);
  return (
    <section class="kinds-card" aria-label="Kinds" data-testid="dash-kinds">
      <h3 title={SESSION_NOTE}>Kinds (this session)</h3>
      <KindList title="Request kinds" noun="requests" items={kinds.reqKinds} testid="kind-req" />
      <KindList title="Response types" noun="responses" items={kinds.resKinds} testid="kind-res" />
      <div class="kinds-extra" data-testid="kinds-graphql" title={SESSION_NOTE}>
        <span>GraphQL requests ({gqlTotal}):</span>
        {GQL_BUCKETS.map((op, i) => (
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
          {"\u26A0"} mismatch {compactCount(kinds.mismatch)}
        </Segment>
      </div>
    </section>
  );
}
