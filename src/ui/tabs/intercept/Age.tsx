import { computed, signal } from "@preact/signals";
import { useMemo } from "preact/hooks";

/** Shared clock: one write per second, read only by the age text nodes. */
export const now = signal(Date.now());

export function formatAge(nowMs: number, pausedAt: number): string {
  const s = Math.max(0, Math.round((nowMs - pausedAt) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
}

/**
 * Passing a computed signal as a child updates its text node directly: the tick never re-renders
 * the row or the list.
 */
export function Age({ pausedAt }: { pausedAt: number }) {
  const text = useMemo(() => computed(() => formatAge(now.value, pausedAt)), [pausedAt]);
  return <>{text}</>;
}
