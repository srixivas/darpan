import { classifyAuth } from "../../shared/auth";
import type { AuthResult } from "../../shared/auth";
import { summarizeKinds, type KindSummary } from "../../shared/kind";
import type { Cdp } from "../session/cdp";
import type { ContextType } from "../session/state";
import type { Body, Header, HttpRequest, HttpResponse } from "../../shared/http";
import type { RequestInitiator } from "../../shared/initiator";

export type InterceptMark = { edited?: boolean; responseEdited?: boolean };

export type EntryState = "pending" | "complete" | "failed";

export type HistoryEntry = {
  /** Monotonically increasing per service-worker lifetime. */
  id: number;
  /** Network requestId (== Fetch networkId); the merge key per root debuggee. */
  requestId: string;
  /** Session that reported the Network events (page, frame, worker or SW context). */
  sessionId?: string;
  /** Tab the request came through. Chrome reuses ids, so read it together with `tabEpoch`. */
  tabId: number;
  /** Counts capture starts, so two attaches to the same tab id stay apart. */
  tabEpoch: number;
  /** Capped title of the tab when it was attached; may be sensitive, so exports omit it. */
  tabTitle?: string;
  /** Whether the tab is incognito; absent until known, and absent counts as unknown (never exported). */
  incognito?: boolean;
  contextType: ContextType;
  resourceType: string;
  /** Epoch ms (wallTime * 1000). */
  startedAt: number;
  durationMs?: number;
  request: HttpRequest;
  response?: HttpResponse;
  mimeType?: string;
  encodedBytes?: number;
  state: EntryState;
  error?: string;
  initiator?: RequestInitiator;
  flags: {
    preflight: boolean;
    fromCache: boolean;
    redirected: boolean;
    requestBodyIncomplete: boolean;
    /** Paused by intercept (absent when never paused). */
    intercepted?: boolean;
    /** Forwarded with a user edit. */
    edited?: boolean;
    /** Response replaced by a user edit (fulfilled). */
    responseEdited?: boolean;
  };
};

export type HistorySummary = Omit<HistoryEntry, "request" | "response" | "initiator"> & {
  method: string;
  url: string;
  status?: number;
  responseBytes?: number;
  hasBody: boolean;
  hasCookie: boolean;
  auth: AuthResult;
  kind: KindSummary;
};

const hasBodyBytes = (b: Body | undefined): boolean =>
  b !== undefined && (b.base64 !== "" || b.truncated === true || b.unavailable !== undefined);

const hasHeader = (headers: Header[], name: string): boolean =>
  headers.some((h) => h.name.toLowerCase() === name);

type KindCacheEntry = {
  request: HttpRequest;
  requestBody: Body | undefined;
  response: HttpResponse | undefined;
  responseBody: Body | undefined;
  kind: KindSummary;
};
const kindCache = new WeakMap<HistoryEntry, KindCacheEntry>();

/**
 * Kinds are detected once per entry and reused until the request, the response or either body
 * object is replaced, so repeated snapshots and change events never re-decode large bodies.
 */
function kindOf(e: HistoryEntry): KindSummary {
  const { request, response } = e;
  const hit = kindCache.get(e);
  if (
    hit &&
    hit.request === request &&
    hit.requestBody === request.body &&
    hit.response === response &&
    hit.responseBody === response?.body
  ) {
    return hit.kind;
  }
  const kind = summarizeKinds(request, response);
  kindCache.set(e, {
    request,
    requestBody: request.body,
    response,
    responseBody: response?.body,
    kind,
  });
  return kind;
}

export function toSummary(e: HistoryEntry): HistorySummary {
  const { request, response, ...rest } = e;
  delete rest.initiator;
  const summary: HistorySummary = {
    ...rest,
    method: request.method,
    url: request.url,
    // A request body Chrome reported but capture failed to fetch still counts.
    hasBody:
      hasBodyBytes(request.body) || hasBodyBytes(response?.body) || e.flags.requestBodyIncomplete,
    hasCookie:
      hasHeader(request.headers, "cookie") ||
      (response !== undefined && hasHeader(response.headers, "set-cookie")),
    auth: classifyAuth(request),
    kind: kindOf(e),
  };
  if (response) summary.status = response.status;
  if (e.encodedBytes !== undefined) summary.responseBytes = e.encodedBytes;
  return summary;
}

export type CollectorDeps = {
  cdp: Cdp;
  contextTypeOf(sessionId?: string): HistoryEntry["contextType"];
  capacity?: number;
  /** Per-entry cap: bodies over it are not fetched, or are stored truncated. Default 10 MB. */
  maxBodyBytes?: number;
  /** Bodies larger than this (or images, media, fonts) are fetched only on demand. Default 1 MB. */
  autoFetchBodyBytes?: number;
  /** Total body bytes kept in history; the oldest bodies are evicted beyond it. Default 64 MB. */
  bodyBudgetBytes?: number;
  /** Request bodies cannot be re-fetched, so they have a separate cap. Default 32 MB. */
  requestBodyBudgetBytes?: number;
  /** Clock for sweeping stale request state (tests). */
  now?: () => number;
  /** Hides Repeater's own marker from recorded URLs. */
  cleanUrl?: (url: string) => string;
};

export interface Collector {
  /** Starts capturing the tab's Network events; the returned function stops it (and supersedes any earlier start). */
  start(tabId: number): () => void;
  /** Sets the title stamped on entries recorded from now on. */
  setTabTitle(title: string): void;
  /** Records the tab's incognito state on this run's entries, including ones already captured. */
  setIncognito(incognito: boolean): void;
  entries(): readonly HistoryEntry[];
  get(id: number): HistoryEntry | undefined;
  onChange(l: (changed: HistoryEntry[]) => void): () => void;
  clear(): void;
  /** Fetches a body that was not auto-loaded or was evicted; resolves when the entry is updated. */
  loadBody(id: number, opts?: { force?: boolean }): Promise<void>;
  /** Sizes of the internal maps, for leak checks. */
  sizes(): {
    slots: number;
    latest: number;
    fetching: number;
    budgeted: number;
    queuedExtra: number;
  };
  /** Flags the entry for a Network requestId (== Fetch networkId); applied on arrival if it is not seen yet. */
  markIntercept(requestId: string, mark: InterceptMark): void;
  /**
   * Response ExtraInfo (original wire headers, incl. Set-Cookie) already received for a response
   * not yet delivered, e.g. one paused by Fetch; undefined when unknown.
   */
  pendingResponseExtra(
    requestId: string,
    statusCode: number,
  ): { headers: Record<string, string>; statusCode: number } | undefined;
  /** Latest normalized initiator for a requestId, matching sessionId first then same-tab fallback. */
  initiatorFor(requestId: string, sessionId?: string): RequestInitiator | undefined;
  /** Notifies when a request's initiator is recorded in Network.requestWillBeSent. */
  onInitiator(
    cb: (target: { requestId: string; sessionId?: string }, initiator: RequestInitiator) => void,
  ): () => void;
}
