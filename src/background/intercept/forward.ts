import type { Collector } from "../capture/types";
import type { Cdp } from "../session/cdp";
import { buildContinue } from "./edit";
import { pausedId } from "./paused";
import type { Outcome } from "./release";
import { buildResponseRelease } from "./response-edit";
import type { PausedItem } from "./types";

type Release = (
  item: PausedItem,
  first: (() => Promise<unknown>) | null,
  warnings: string[],
) => Promise<Outcome>;

/** Forwarding per stage: builds the CDP call from an optional edit and hands it to `release`. */
export function createForwarders(ctx: {
  cdp: Pick<Cdp, "send">;
  collector: Pick<Collector, "markIntercept">;
  flags: Set<string>;
  release: Release;
}) {
  const { cdp, collector, flags, release } = ctx;

  async function request(item: PausedItem, raw?: string, interceptResponse?: boolean) {
    const built = raw === undefined ? null : buildContinue(item, raw);
    if (built && !built.ok) return { ok: false, warnings: [], error: built.error };
    const params = built?.params ?? { requestId: item.fetchRequestId };
    const flag = pausedId(item.target.sessionId, item.fetchRequestId);
    // interceptResponse makes Chrome pause this request's response even without a Response pattern.
    if (interceptResponse) flags.add(flag);
    const plain = Object.keys(params).length === 1 && !interceptResponse;
    const send = plain
      ? null
      : () =>
          cdp.send(item.target, "Fetch.continueRequest", {
            ...params,
            ...(interceptResponse && { interceptResponse: true }),
          });
    const out = await release(item, send, built?.warnings ?? []);
    if (!out.ok) flags.delete(flag);
    if (out.ok && built?.edited && item.networkId) {
      collector.markIntercept(item.networkId, { edited: true });
    }
    return out;
  }

  async function response(item: PausedItem, raw?: string): Promise<Outcome> {
    const built = raw === undefined ? null : buildResponseRelease(item, raw);
    if (built && !built.ok) return { ok: false, warnings: [], error: built.error };
    const call = built?.send;
    const send = call
      ? () =>
          call.method === "Fetch.fulfillRequest"
            ? cdp.send(item.target, call.method, call.params)
            : cdp.send(item.target, call.method, call.params)
      : null;
    const out = await release(item, send, built?.warnings ?? []);
    if (out.ok && built?.edited && item.networkId) {
      collector.markIntercept(item.networkId, { responseEdited: true });
    }
    return out;
  }

  return { request, response };
}
