/**
 * The editor reports keystrokes after a short pause. An action that reads the draft (Forward, Drop,
 * Send to Repeater) must see what is on screen, so it asks the editor to report first.
 */
let flush: (() => void) | null = null;

/** Registers the active editor's flush; returns the function that unregisters it. */
export function registerPendingEdit(fn: () => void): () => void {
  flush = fn;
  return () => {
    if (flush === fn) flush = null;
  };
}

export function flushPendingEdit(): void {
  flush?.();
}
