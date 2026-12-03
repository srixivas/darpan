export type Extra = { headers: Record<string, string>; statusCode: number };

// ExtraInfo travels on a separate pipe, so for each hop it may arrive before or after its main
// event. `queue` holds ExtraInfo that came first; `awaiting` holds entry ids whose main event
// came first. Hops of one requestId (redirects) are matched in order.
//
// Known limitation: request ExtraInfo carries no status or URL, so request hops are paired purely
// first-in-first-out. If Chrome skips one hop's ExtraInfo without telling us (only cache and
// service-worker redirects are detected, see `skipsRequestExtra`), later hops can be misattributed.
export type Hop = { awaiting: number[]; queue: Extra[] };
export type Hops = { req: Hop; resp: Hop };

export const createHops = (): Hops => ({
  req: { awaiting: [], queue: [] },
  resp: { awaiting: [], queue: [] },
});

// ExtraInfo that never finds its main event must not pile up for a request that never completes.
const MAX_QUEUED = 64;
const enqueue = (h: Hop, extra: Extra): void => {
  if (h.queue.length >= MAX_QUEUED) h.queue.shift();
  h.queue.push(extra);
};

/** Oldest queued ExtraInfo; with a status, the oldest one for that status (a stray one must not block). */
function takeQueued(h: Hop, statusCode?: number): Extra | undefined {
  const at = statusCode === undefined ? 0 : h.queue.findIndex((x) => x.statusCode === statusCode);
  return at >= 0 ? h.queue.splice(at, 1)[0] : undefined;
}

/** A redirect served from cache or a service worker never produces request ExtraInfo for the next hop. */
export const skipsRequestExtra = (redirect: {
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
}): boolean => !!(redirect.fromDiskCache || redirect.fromServiceWorker);

/** A new request hop: returns ExtraInfo that already arrived, otherwise waits for it. */
export function claimRequestExtra(hops: Hops, id: number): Extra | undefined {
  const queued = takeQueued(hops.req);
  if (!queued) hops.req.awaiting.push(id);
  return queued;
}

/** A response hop whose ExtraInfo is expected (`expect`); returns it if it already arrived. */
export function claimResponseExtra(
  hops: Hops,
  id: number,
  statusCode: number,
  expect: boolean,
): Extra | undefined {
  if (!expect) return undefined;
  const queued = takeQueued(hops.resp, statusCode);
  if (!queued) hops.resp.awaiting.push(id);
  return queued;
}

/** Request ExtraInfo arrived: returns the entry waiting for it, or queues it. */
export function resolveRequestExtra(hops: Hops, headers: Extra["headers"]): number | undefined {
  const id = hops.req.awaiting.shift();
  if (id === undefined) enqueue(hops.req, { headers, statusCode: 0 });
  return id;
}

/**
 * Response ExtraInfo arrived: returns the waiting entry with the same status, falling back only to
 * one that has no response yet; otherwise queues it for a later hop.
 */
export function resolveResponseExtra(
  hops: Hops,
  extra: Extra,
  responseStatus: (id: number) => number | undefined,
): number | undefined {
  const { awaiting } = hops.resp;
  let at = awaiting.findIndex((id) => responseStatus(id) === extra.statusCode);
  if (at < 0) at = awaiting.findIndex((id) => responseStatus(id) === undefined);
  if (at < 0) {
    enqueue(hops.resp, extra);
    return undefined;
  }
  return awaiting.splice(at, 1)[0];
}

export const responseSettled = (hops: Hops): boolean => hops.resp.awaiting.length === 0;

export function abandonResponses(hops: Hops): void {
  hops.resp.awaiting = [];
}
