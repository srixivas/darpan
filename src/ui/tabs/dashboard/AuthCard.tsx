import type { AuthResult } from "../../../shared/auth";
import { AUTH_COLUMNS, AUTH_ROWS, type AuthColumn } from "../../../shared/stats/auth-grid";
import type { AuthStats } from "../../../shared/stats/auth-grid";
import { queryFor } from "../../../shared/stats/to-query";
import { compactCount } from "../../../shared/stats/format";
import { Pill } from "../../components/Pill";
import { applyToHistory } from "../../state/dashboard-state";

const result = (authn: boolean): AuthResult => ({
  state: authn ? "authn" : "unauthn",
  signals: [],
});

/** Authn vs unauthn counts and an auth x status cross-tab; a cell opens History filtered to it. */
export function AuthCard({ auth }: { auth: AuthStats }) {
  return (
    <section class="auth-card" aria-label="Authentication" data-testid="dash-auth">
      <h3>Auth</h3>
      <div class="auth-totals">
        {AUTH_ROWS.map((row, r) => (
          <span key={row} class="auth-total" data-testid={`auth-total-${row}`}>
            <Pill kind="auth" value={result(r === 0)} />
            <strong>{compactCount(auth.totals[r] ?? 0)}</strong>
          </span>
        ))}
      </div>
      <table class="auth-grid" data-testid="auth-grid">
        <caption>
          Requests by auth state and status. 401 and 403 are also counted in 4xx. Any cookie counts
          as authn.
        </caption>
        <thead>
          <tr>
            <th scope="col">auth</th>
            {AUTH_COLUMNS.map((c) => (
              <th key={c} scope="col">
                {c === "401" || c === "403" ? `of which ${c}` : c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {AUTH_ROWS.map((row, r) => (
            <tr key={row}>
              <th scope="row">{row}</th>
              {AUTH_COLUMNS.map((col: AuthColumn, c) => {
                const n = auth.cells[r]?.[c] ?? 0;
                const q = queryFor({ kind: "auth", authn: r === 0, column: col });
                return (
                  <td key={col}>
                    {n === 0 || q === null ? (
                      <span class="auth-zero">{n}</span>
                    ) : (
                      <button
                        type="button"
                        class="auth-cell"
                        data-testid={`auth-cell-${row}-${col}`}
                        title={`Filter History: ${q}`}
                        aria-label={`${row}, ${col}: ${n} requests. Filter History`}
                        onClick={() => applyToHistory(q)}
                      >
                        {n}
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
