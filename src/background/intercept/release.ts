import type { Cdp } from "../session/cdp";
import { errorMessage } from "../session/state";
import type { ForwardResult, PausedItem } from "./types";

export type Outcome = { ok: boolean; warnings: string[]; error?: string };

const HELD = "(request may still be held)";

/**
 * Sends `first` (or a plain continue when null). If it fails, falls back to a plain continue so
 * nothing stays paused; when that fails too, both errors are reported.
 */
export async function releaseItem(
  cdp: Pick<Cdp, "send">,
  item: PausedItem,
  first: (() => Promise<unknown>) | null,
  warnings: string[],
): Promise<Outcome> {
  const plain = (): Promise<unknown> =>
    cdp.send(item.target, "Fetch.continueRequest", { requestId: item.fetchRequestId });
  try {
    await (first ?? plain)();
    return { ok: true, warnings };
  } catch (err) {
    if (!first)
      return { ok: false, warnings, error: `continue failed: ${errorMessage(err)} ${HELD}` };
    try {
      await plain();
      return { ok: false, warnings, error: errorMessage(err) };
    } catch (err2) {
      const both = `${errorMessage(err)}; fallback continue failed: ${errorMessage(err2)} ${HELD}`;
      return { ok: false, warnings, error: both };
    }
  }
}

/** Runs `fn` for every id concurrently; one result per id, in order, and never rejects. */
export async function eachId(
  ids: string[],
  fn: (id: string) => Promise<ForwardResult>,
): Promise<ForwardResult[]> {
  const settled = await Promise.allSettled(ids.map(fn));
  return settled.map((s, i): ForwardResult =>
    s.status === "fulfilled"
      ? s.value
      : { id: ids[i] ?? "", ok: false, warnings: [], error: errorMessage(s.reason) },
  );
}
