import { CopyForLlm } from "../../components/CopyForLlm";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import { online, session } from "../../state/bg-client";
import {
  sendActive,
  setFollowRedirects,
  stepHistory,
  type RepeaterTab,
} from "../../state/repeater-store";
import { curlRequestFromRaw } from "../intercept/curl-source";
import { llmSourceFromRaw } from "../intercept/llm-source";
import { mac } from "../intercept/intercept-keys";
import { ariaShortcut, shortcutLabel } from "../intercept/shortcut";

function latestResponse(tab: RepeaterTab) {
  const result = tab.history[tab.cursor]?.result;
  if (!result || result.error !== undefined) return undefined;
  const { status, statusText, httpVersion, headers, body } = result;
  return {
    value: { status, statusText, httpVersion, headers, ...(body ? { body } : {}) },
    durationMs: result.timings.ms,
  };
}

function inferScheme(tab: RepeaterTab): "http" | "https" {
  if (tab.scheme) return tab.scheme;
  const s = session.value;
  if (s.kind === "attached" && s.url.startsWith("http://")) return "http";
  return "https";
}

type Props = {
  tab: RepeaterTab;
  sending: boolean;
  onOpenPasteCurl: () => void;
};

export function RepeaterControls({ tab, sending, onOpenPasteCurl }: Props) {
  const canBack = tab.cursor > 0;
  const canForward = tab.cursor >= 0 && tab.cursor < tab.history.length - 1;

  return (
    <div class="rep-controls">
      <button
        type="button"
        class="primary"
        data-testid="repeater-send"
        disabled={sending || !online.value}
        aria-busy={sending}
        title={`Send request (${shortcutLabel("forward", mac)})`}
        aria-keyshortcuts={ariaShortcut("forward", mac)}
        onClick={() => sendActive()}
      >
        {sending ? (
          "Sending…"
        ) : (
          <>
            Send <kbd>{shortcutLabel("forward", mac)}</kbd>
          </>
        )}
      </button>
      <div class="rep-history-nav">
        <button
          type="button"
          data-testid="repeater-back"
          disabled={!canBack}
          title="Previous request in tab history"
          onClick={() => stepHistory(tab.id, -1)}
        >
          ← Back
        </button>
        <button
          type="button"
          data-testid="repeater-forward"
          disabled={!canForward}
          title="Next request in tab history"
          onClick={() => stepHistory(tab.id, 1)}
        >
          Forward →
        </button>
        {tab.history.length > 0 && (
          <span class="rep-history-pos" data-testid="repeater-history-pos">
            {tab.cursor + 1}/{tab.history.length}
          </span>
        )}
      </div>
      <label class="rep-follow">
        <input
          type="checkbox"
          data-testid="repeater-follow-redirects"
          checked={tab.followRedirects}
          onChange={(e) => setFollowRedirects(tab.id, e.currentTarget.checked)}
        />{" "}
        Follow redirects
      </label>
      <button type="button" data-testid="repeater-paste-curl" onClick={onOpenPasteCurl}>
        Paste cURL
      </button>
      <CopyCurlButton key={tab.id} source={() => curlRequestFromRaw(tab.raw, inferScheme(tab))} />
      <CopyForLlm
        key={`llm-${tab.id}`}
        source={() => llmSourceFromRaw(tab.raw, inferScheme(tab), latestResponse(tab))}
      />
    </div>
  );
}
