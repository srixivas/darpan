import {
  acceptResponsibleUse,
  declineResponsibleUse,
  online,
  responsibleUsePromptOpen,
  synced,
  uiSettings,
} from "../state/bg-client";

export function ResponsibleUseGate() {
  if (!synced.value || uiSettings.value.responsibleUseAcked || !responsibleUsePromptOpen.value) {
    return null;
  }

  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="responsible-use-title"
      data-testid="responsible-use-modal"
    >
      <div class="modal">
        <h2 id="responsible-use-title">Authorized testing only</h2>
        <p>Darpan is for systems you own or have written permission to test.</p>
        <div class="modal-actions">
          <button
            type="button"
            data-testid="responsible-use-decline"
            onClick={declineResponsibleUse}
          >
            Decline
          </button>
          <button
            type="button"
            class="primary"
            data-testid="responsible-use-accept"
            disabled={!online.value}
            onClick={acceptResponsibleUse}
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
