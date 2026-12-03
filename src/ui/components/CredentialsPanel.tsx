import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { detectCredentials, type CredentialMatch } from "../../shared/credentials";
import { rawSpanToLfSpan } from "../../shared/params";
import { credentialRules } from "../state/credential-rules";
import { copyText } from "./clipboard";
import type { CredentialDirection } from "./credential-highlight";
import { filterCredentialMatches, sourceBadgeLabel, toggleRevealedId } from "./credentials-helpers";

type Props = {
  raw: string;
  direction: CredentialDirection;
  onSelectSpan?: ((span: { start: number; end: number }) => void) | undefined;
  onFindInHistory?: ((value: string) => void) | undefined;
};

function stripAuthScheme(value: string): string {
  return value.replace(/^(?:Bearer|Basic|Digest)[ \t]+/i, "");
}

/**
 * DevTools-style table listing credentials detected in an HTTP message.
 * Secret values are masked by default and revealed only on explicit per-row toggle.
 */
export function CredentialsPanel({ raw, direction, onSelectSpan, onFindInHistory }: Props) {
  const [query, setQuery] = useState("");
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const rules = credentialRules.value;

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearCopyTimer();
    setRevealed(new Set());
    setCopiedId(null);
    return clearCopyTimer;
  }, [raw, direction, rules]);

  const matches = useMemo(
    () => detectCredentials(raw, { direction, rules }),
    [raw, direction, rules],
  );
  const visible = useMemo(() => filterCredentialMatches(matches, query), [matches, query]);

  const handleCopy = async (match: CredentialMatch) => {
    const ok = await copyText(match.value);
    if (ok) {
      clearCopyTimer();
      setCopiedId(match.id);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedId((cur) => (cur === match.id ? null : cur));
      }, 1500);
    }
  };

  return (
    <div class="credentials-panel" data-testid="credentials-panel">
      <div class="credentials-toolbar">
        <input
          type="search"
          class="credentials-filter"
          placeholder="Filter credentials (name, source, details)…"
          aria-label="Filter credentials"
          data-testid="credentials-filter"
          value={query}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        />
        <span class="credentials-count" data-testid="credentials-count">
          {visible.length}
          {visible.length !== matches.length ? ` / ${matches.length}` : ""}
        </span>
      </div>

      {visible.length === 0 ? (
        <div class="credentials-empty" data-testid="credentials-empty">
          {matches.length === 0
            ? "No credentials detected in this message."
            : "No credentials match the current filter."}
        </div>
      ) : (
        <div class="credentials-table-wrap">
          <table class="credentials-table">
            <thead>
              <tr>
                <th class="cred-col-name">Name</th>
                <th class="cred-col-val">Value</th>
                <th class="cred-col-source">Source</th>
                <th class="cred-col-details">Details</th>
                <th class="cred-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((match) => {
                const isRevealed = revealed.has(match.id);
                const displayValue = isRevealed ? match.value : match.maskedValue;
                return (
                  <tr key={match.id} data-testid="credential-row">
                    <td class="cred-col-name">
                      <span class="cred-name">{match.name}</span>
                    </td>
                    <td class="cred-col-val">
                      <div class="cred-val-cell">
                        <code class="cred-value" data-testid="credential-value">
                          {displayValue}
                        </code>
                        <button
                          type="button"
                          class="cred-btn"
                          data-testid="credential-reveal"
                          aria-label={`${isRevealed ? "Hide" : "Reveal"} ${match.name}`}
                          aria-pressed={isRevealed}
                          onClick={() => setRevealed((prev) => toggleRevealedId(prev, match.id))}
                        >
                          {isRevealed ? "Hide" : "Reveal"}
                        </button>
                        <button
                          type="button"
                          class="cred-btn"
                          data-testid="credential-copy"
                          aria-label={`Copy ${match.name}`}
                          onClick={() => void handleCopy(match)}
                        >
                          {copiedId === match.id ? "Copied secret" : "Copy"}
                        </button>
                      </div>
                    </td>
                    <td class="cred-col-source">
                      <span class="cred-source-badge">{sourceBadgeLabel(match.source)}</span>
                    </td>
                    <td class="cred-col-details">
                      <span class="cred-details" title={match.details}>
                        {match.details || match.kind}
                      </span>
                    </td>
                    <td class="cred-col-actions">
                      <div class="cred-actions">
                        {onSelectSpan && match.span && (
                          <button
                            type="button"
                            class="cred-btn"
                            data-testid="credential-jump"
                            aria-label={`Jump to Raw for ${match.name}`}
                            onClick={() => {
                              if (match.span) onSelectSpan(rawSpanToLfSpan(raw, match.span));
                            }}
                          >
                            Jump to Raw
                          </button>
                        )}
                        {onFindInHistory && (
                          <button
                            type="button"
                            class="cred-btn"
                            data-testid="credential-find-history"
                            aria-label={`Find ${match.name} in History`}
                            onClick={() => onFindInHistory(stripAuthScheme(match.value))}
                          >
                            Find in History
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
