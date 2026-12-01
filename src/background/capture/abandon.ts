import type { Ring } from "./ring";
import type { HistoryEntry } from "./types";

/**
 * On stop nothing more will arrive: fail pending entries and mark in-flight body fetches
 * unavailable so the UI does not wait forever. Returns the changed entries.
 */
export function abandonOpen(
  ring: Ring<HistoryEntry>,
  fetching: ReadonlySet<number>,
): HistoryEntry[] {
  const changed: HistoryEntry[] = [];
  for (const e of ring.entries()) {
    const next =
      e.state === "pending"
        ? ring.update(e.id, (x) => ({ ...x, state: "failed", error: "detached" }))
        : fetching.has(e.id) && e.response
          ? ring.update(e.id, (x) => ({
              ...x,
              ...(x.response && {
                response: { ...x.response, body: { base64: "", unavailable: "detached" } },
              }),
            }))
          : undefined;
    if (next) changed.push(next);
  }
  return changed;
}
