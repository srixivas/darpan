import { useEffect, useRef, useState } from "preact/hooks";
import { formatInitiatorSummary, type RequestInitiator } from "../../shared/initiator";
import { copyText } from "./clipboard";

const COPIED_RESET_MS = 1500;

/** Compact initiator attribution line with optional source location copy and collapsible stack. */
export function InitiatorLine({ initiator }: { initiator?: RequestInitiator | undefined }) {
  const summary = formatInitiatorSummary(initiator);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const genRef = useRef(0);

  useEffect(() => {
    setCopied(false);
    return () => {
      genRef.current += 1;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [summary.sourceLocation]);

  async function handleCopy(): Promise<void> {
    if (!summary.sourceLocation) return;
    const gen = genRef.current;
    if (!(await copyText(summary.sourceLocation)) || gen !== genRef.current) return;
    setCopied(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, COPIED_RESET_MS);
  }

  return (
    <div class="initiator-line" data-testid="initiator-line">
      <span class="initiator-label">Initiated by</span>
      <span class="initiator-primary">{summary.primaryLabel}</span>
      {summary.sourceLocation && (
        <>
          <code class="initiator-loc" data-testid="initiator-source">
            {summary.sourceLocation}
          </code>
          <button
            type="button"
            class="initiator-copy"
            data-testid="initiator-copy"
            aria-label={
              copied ? "Copied initiator source location" : "Copy initiator source location"
            }
            onClick={handleCopy}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </>
      )}
      {summary.gestureLabel && (
        <span class="initiator-badge" data-testid="initiator-gesture">
          {summary.gestureLabel}
        </span>
      )}
      {initiator?.inheritedFromRedirect && (
        <span class="initiator-badge" data-testid="initiator-redirect">
          via redirect
        </span>
      )}
      {summary.frames.length > 1 && (
        <details class="initiator-stack">
          <summary>Call stack ({summary.frames.length} frames)</summary>
          <ol class="initiator-frames">
            {summary.frames.map((frame, i) => {
              const loc = frame.url
                ? `${frame.url}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`
                : `<anonymous>:${frame.lineNumber + 1}:${frame.columnNumber + 1}`;
              return (
                <li key={`${i}-${frame.url}-${frame.lineNumber}-${frame.columnNumber}`}>
                  <span class="initiator-fn">{frame.functionName || "<anonymous>"}</span>{" "}
                  <code class="initiator-frame-loc">{loc}</code>
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </div>
  );
}
