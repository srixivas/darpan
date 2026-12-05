import { useState } from "preact/hooks";
import { copyText } from "./clipboard";

/** Below this the URL fits the two-line clamp at any panel width, so no toggle is offered. */
const CLAMP_THRESHOLD = 80;

type Props = { url: string; testId: string };

/**
 * A full URL that cannot grow its container: two lines with an ellipsis, or a scrollable box of
 * bounded height when expanded. The complete text stays in the DOM and in `aria-label`.
 */
export function LongUrl({ url, testId }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const long = url.length > CLAMP_THRESHOLD;

  async function copy(): Promise<void> {
    setCopied(await copyText(url));
  }

  return (
    <div class="long-url">
      <span
        class={expanded ? "long-url-text expanded" : "long-url-text"}
        data-testid={testId}
        title={url}
        aria-label={url}
        tabIndex={expanded ? 0 : undefined}
      >
        {url}
      </span>
      {long && (
        <span class="long-url-actions">
          <button
            type="button"
            data-testid={`${testId}-toggle`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide full URL" : "Show full URL"}
          </button>
          <button type="button" data-testid={`${testId}-copy`} onClick={copy}>
            {copied ? "Copied" : "Copy URL"}
          </button>
        </span>
      )}
    </div>
  );
}
