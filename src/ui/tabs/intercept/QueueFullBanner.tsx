import { intercept } from "../../state/intercept-state";

/** Pauses past the queue cap were let through; the user must know the queue is not everything. */
export function QueueFullBanner() {
  const n = intercept.value.state.overflow;
  if (n === 0) return null;
  return (
    <p class="queue-full" role="alert" data-testid="queue-full">
      Queue full — {n} {n === 1 ? "request" : "requests"} passed through unpaused. Forward or drop
      paused items to make room.
    </p>
  );
}
