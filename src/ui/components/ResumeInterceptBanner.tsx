import { online, send } from "../state/bg-client";
import { beginEnable, intercept, requestsBusy } from "../state/intercept-state";

/** One-click banner shown after a browser restart when request interception was previously on. */
export function ResumeInterceptBanner() {
  const { state } = intercept.value;
  if (state.resumeBanner !== true) return null;
  const busy = requestsBusy(state);
  return (
    <div class="resume-intercept-banner" role="status" data-testid="resume-intercept-banner">
      <span>Resume interception?</span>
      <button
        type="button"
        data-testid="resume-intercept-btn"
        disabled={!online.value || busy}
        onClick={() => {
          if (send({ type: "intercept.set", requests: true })) beginEnable();
        }}
      >
        Resume
      </button>
      <button
        type="button"
        class="secondary"
        data-testid="dismiss-intercept-btn"
        disabled={!online.value}
        onClick={() => send({ type: "intercept.dismissResumeBanner" })}
      >
        Dismiss
      </button>
    </div>
  );
}
