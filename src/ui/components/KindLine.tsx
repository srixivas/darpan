import { useMemo } from "preact/hooks";
import { summarizeKinds, type KindSummary } from "../../shared/kind";
import type { HttpRequest, HttpResponse } from "../../shared/http";
import { KIND_NAMES, mismatchText } from "./kind-pill";
import { Pill } from "./Pill";

function Gql({ s }: { s: NonNullable<KindSummary["gql"]> }) {
  return (
    <span class="kind-gql" data-testid="detail-gql">
      {s.op}
      {s.name !== undefined && <strong class="kind-gql-name"> {s.name}</strong>}
      {s.batch !== undefined && <span> (batch of {s.batch})</span>}
      {s.introspection && <span class="kind-badge">introspection</span>}
      {s.persisted && <span class="kind-badge">persisted</span>}
    </span>
  );
}

/** What the request and response are (GraphQL, JSON, form, ...), from names and flags only. */
export function KindLine({
  request,
  response,
}: {
  request: HttpRequest;
  response?: HttpResponse | undefined;
}) {
  const k = useMemo(() => summarizeKinds(request, response), [request, response]);
  return (
    <div class="kind-line" data-testid="detail-kind">
      <Pill kind="kind" value={k} />
      <span data-testid="detail-kind-req">Request: {KIND_NAMES[k.req]}</span>
      {k.gql && <Gql s={k.gql} />}
      {k.res !== undefined && (
        <span data-testid="detail-kind-res">Response: {KIND_NAMES[k.res]}</span>
      )}
      {k.mismatch && (
        <span class="kind-mismatch" data-testid="detail-kind-mismatch">
          <Pill kind="mismatch" value={k.mismatch} /> {k.mismatch.side}: {mismatchText(k.mismatch)}
        </span>
      )}
    </div>
  );
}
