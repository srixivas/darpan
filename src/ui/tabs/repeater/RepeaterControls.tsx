import {
  COPY_CURL_ACTION_ID,
  REPEATER_SEND_ACTION_ID,
  type RepeaterActionCtx,
} from "../../actions";
import { ActionBar } from "../../components/ActionBar";
import { ActionButton } from "../../components/ActionButton";
import { useCopyActions } from "../../components/use-copy-actions";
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
  const copy = useCopyActions(tab.id);
  const repCtx: RepeaterActionCtx = {
    surface: "repeater",
    tab,
    sending,
    online: online.value,
    scheme: inferScheme(tab),
    onOpenPasteCurl,
    ...copy.callbacks,
  };

  const followControl = (
    <label class="rep-follow action-checkbox">
      <input
        type="checkbox"
        data-testid="repeater-follow-redirects"
        checked={tab.followRedirects}
        onChange={(e) => setFollowRedirects(tab.id, e.currentTarget.checked)}
      />
      <span>Follow redirects</span>
    </label>
  );

  const historyPos =
    tab.history.length > 0 ? (
      <span class="rep-history-pos" data-testid="repeater-history-pos">
        {tab.cursor + 1}/{tab.history.length}
      </span>
    ) : undefined;

  return (
    <>
      <ActionBar
        surface="repeater"
        ctx={repCtx}
        ariaLabel="Repeater actions"
        testId="repeater-controls"
        className="rep-controls"
        pinnedIds={[COPY_CURL_ACTION_ID]}
        groupExtras={{
          Send: followControl,
          Copy: copy.controls,
          ...(historyPos !== undefined ? { Inspect: historyPos } : {}),
        }}
        renderAction={(action, props) =>
          action.id === REPEATER_SEND_ACTION_ID ? (
            <ActionButton
              key={action.id}
              actionId={action.id}
              ctx={repCtx}
              tabIndex={props.tabIndex}
              ariaBusy={sending}
              showShortcutBadge={!sending}
            />
          ) : undefined
        }
      />
      {copy.modals}
    </>
  );
}
