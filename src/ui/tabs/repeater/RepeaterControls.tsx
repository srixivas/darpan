import {
  PASTE_CURL_ACTION_ID,
  REPEATER_BACK_ACTION_ID,
  REPEATER_FORWARD_ACTION_ID,
  REPEATER_SEND_ACTION_ID,
  listActions,
  type RepeaterActionCtx,
} from "../../actions";
import { ActionButton } from "../../components/ActionButton";
import { CopyCurlButton } from "../../components/CopyCurlButton";
import { CopyForLlm } from "../../components/CopyForLlm";
import { online, session } from "../../state/bg-client";
import { setFollowRedirects, type RepeaterTab } from "../../state/repeater-store";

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
  const repCtx: RepeaterActionCtx = {
    surface: "repeater",
    tab,
    sending,
    online: online.value,
    scheme: inferScheme(tab),
    onOpenPasteCurl,
  };
  const pluginActions = listActions("repeater").filter((a) => !a.core);

  return (
    <div class="rep-controls">
      <ActionButton
        actionId={REPEATER_SEND_ACTION_ID}
        ctx={repCtx}
        ariaBusy={sending}
        showShortcutBadge={!sending}
      />
      <div class="rep-history-nav">
        <ActionButton actionId={REPEATER_BACK_ACTION_ID} ctx={repCtx} />
        <ActionButton actionId={REPEATER_FORWARD_ACTION_ID} ctx={repCtx} />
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
      <ActionButton actionId={PASTE_CURL_ACTION_ID} ctx={repCtx} />
      <CopyCurlButton key={tab.id} ctx={repCtx} />
      <CopyForLlm key={`llm-${tab.id}`} ctx={repCtx} />
      {pluginActions.map((a) => (
        <ActionButton key={a.id} actionId={a.id} ctx={repCtx} />
      ))}
    </div>
  );
}
