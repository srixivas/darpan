import { resultLabels, results } from "../../state/intercept-state";
import { summarizeResults } from "../../state/intercept-store";

/** Outcome of the latest action; lives outside the item panel so it survives an emptied queue. */
export function ResultsPanel() {
  const { lines, okCount } = summarizeResults(results.value, resultLabels.value);
  const errors = lines.filter((l) => l.error);
  const warnings = lines.filter((l) => !l.error);
  return (
    <div class="results" data-testid="intercept-results" hidden={results.value.length === 0}>
      {/* Always rendered: a live region must exist before its text changes to be announced. */}
      <span class="results-ok" role="status">
        {results.value.length > 0 && `${okCount} of ${results.value.length} sent`}
      </span>
      {errors.length > 0 && (
        <ul class="warnings err" role="alert" data-testid="intercept-errors">
          {errors.map((l, i) => (
            <li key={i}>
              {l.label}: {l.text}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul class="warnings" role="status" data-testid="intercept-warnings">
          {warnings.map((l, i) => (
            <li key={i}>
              {l.label}: {l.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
