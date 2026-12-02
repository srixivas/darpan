import { RESPONSE_MODES, type ResponseMode } from "../../shared/dto";
import { online, send } from "../state/bg-client";
import {
  effectiveResponseMode,
  intercept,
  pendingResponseMode,
  wantResponse,
} from "../state/intercept-state";

const LABELS: Record<ResponseMode, string> = {
  off: "Off",
  marked: "Marked only",
  all: "All",
};

const HINTS: Record<ResponseMode, string> = {
  off: "Off: never pause responses; the per-request response controls are disabled",
  marked: "Marked only: pause the response only for requests you tick or forward with response",
  all: "All: pause every response",
};

export type ResponseModeRadiosProps = {
  /** Called synchronously inside the user-gesture handler before sending the command. */
  onBeforeSend?: (mode: ResponseMode) => void;
};

/** Shared 3-option response interception selector used by both InterceptBar and PopupToggles. */
export function ResponseModeRadios({ onBeforeSend }: ResponseModeRadiosProps) {
  const mode = effectiveResponseMode(intercept.value.state);

  const select = (next: ResponseMode) => {
    onBeforeSend?.(next);
    pendingResponseMode.value = next;
    if (next === "off") wantResponse.value = new Set();
    send({ type: "intercept.responses", enabled: next === "all", mode: next });
  };

  return (
    <fieldset class="response-mode" role="radiogroup" aria-label="Intercept responses">
      <span class="response-mode-label" aria-hidden="true">
        Responses:
      </span>
      {RESPONSE_MODES.map((value) => (
        <label key={value} title={HINTS[value]}>
          <input
            type="radio"
            name="intercept-responses"
            value={value}
            data-testid={`intercept-responses-${value}`}
            disabled={!online.value}
            checked={mode === value}
            onChange={() => select(value)}
          />{" "}
          {LABELS[value]}
        </label>
      ))}
    </fieldset>
  );
}
