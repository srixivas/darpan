import type { Scope } from "./filter/scope";
import type { AuthResult } from "./auth/types";
import type { KindSummary } from "./kind/summary";
import type { Body, Header, HttpRequest, HttpResponse } from "./http";
import type { RequestInitiator } from "./initiator";

/** Plain-data mirrors of the background session/capture types, safe to structured-clone over a port. */

export type ContextTypeDto = "page" | "iframe" | "worker" | "service_worker" | "other";

export type ChildTargetDto = { sessionId: string; type: string; url: string };

/**
 * Why a session ended: `user` is Darpan's own Detach; `user-canceled` is the browser's "stop
 * debugging" bar; `devtools` is DevTools taking the debugger; `discarded` is the browser freeing the
 * tab's memory (reattach reloads it); `unknown` is any other reason Chrome reports.
 */
export const DETACH_REASONS = [
  "user",
  "tab-closed",
  "restricted",
  "replaced",
  "user-canceled",
  "devtools",
  "discarded",
  "unknown",
] as const;
export type DetachReason = (typeof DETACH_REASONS)[number];

export type SessionStateDto =
  | { kind: "detached"; reason?: DetachReason; tabId?: number }
  | { kind: "attaching"; tabId: number }
  | { kind: "attached"; tabId: number; title: string; url: string; children: ChildTargetDto[] }
  | { kind: "error"; tabId?: number; message: string };

export type HistorySummaryDto = {
  id: number;
  requestId: string;
  sessionId?: string;
  /** Tab the request came through; Chrome reuses ids, so pair it with `tabEpoch`. */
  tabId?: number;
  /** Capture-start counter that tells apart two attaches to the same tab id. */
  tabEpoch?: number;
  /** Capped tab title. May be sensitive: exports and redacted copies leave it out. */
  tabTitle?: string;
  /** Absent means unknown: exports treat it like incognito. */
  incognito?: boolean;
  contextType: ContextTypeDto;
  resourceType: string;
  startedAt: number;
  durationMs?: number;
  mimeType?: string;
  encodedBytes?: number;
  state: "pending" | "complete" | "failed";
  error?: string;
  flags: {
    preflight: boolean;
    fromCache: boolean;
    redirected: boolean;
    requestBodyIncomplete: boolean;
    /** Paused by intercept (absent when never paused). */
    intercepted?: boolean;
    /** Forwarded with a user edit. */
    edited?: boolean;
    /** Response replaced by a user edit. */
    responseEdited?: boolean;
  };
  method: string;
  url: string;
  status?: number;
  responseBytes?: number;
  /** A request or response body was captured, or one existed that could not be. */
  hasBody?: boolean;
  /** The request sent a Cookie header or the response set a cookie. */
  hasCookie?: boolean;
  /** Whether the request carried credentials, and which kinds (labels only, never values). */
  auth?: AuthResult;
  /** Request and response kinds with GraphQL labels (names only, never body values). */
  kind?: KindSummary;
};

export type HistoryEntryDto = Omit<
  HistorySummaryDto,
  "method" | "url" | "status" | "responseBytes" | "hasBody" | "hasCookie" | "auth" | "kind"
> & {
  request: HttpRequest;
  response?: HttpResponse;
  initiator?: RequestInitiator;
};

/** How responses are intercepted: none, only requests marked on forward, or every in-scope response. */
export const RESPONSE_MODES = ["off", "marked", "all"] as const;
export type ResponseMode = (typeof RESPONSE_MODES)[number];

export const REQUESTS_PHASES = ["off", "enabling", "on", "disabling"] as const;
export type RequestsPhase = (typeof REQUESTS_PHASES)[number];

export type InterceptStateDto = {
  /** Requests are being paused right now (phase "on" or "disabling"). */
  requests: boolean;
  requestsPhase: RequestsPhase;
  /** Grows with every state change; a snapshot older than one already shown is stale. */
  seq: number;
  /** Frames or workers Fetch could not be enabled on while the root is; they are not intercepted. */
  uncovered: number;
  /** Why the last enable failed. */
  requestsError?: string;
  responses: boolean;
  responseMode: ResponseMode;
  scope: Scope;
  /** Pauses that went through unpaused because the queue was full, since it was last empty. */
  overflow: number;
  /**
   * Interception was switched off because no Darpan window stayed open; shown until the user
   * dismisses it. The user's wish is kept, so reopening Darpan resumes interception.
   */
  notice?: string;
  /**
   * Request interception was active before a browser restart and was reset to off on startup;
   * shown once per browser start until the user resumes or dismisses.
   */
  resumeBanner?: boolean;
};

/** A paused request or response, as the Intercept editor shows it. */
export type PausedItemDto = {
  id: string;
  stage: "request" | "response";
  method: string;
  url: string;
  resourceType: string;
  pausedAt: number;
  /** Response stage only. */
  status?: number;
  /**
   * Changes whenever the item's content does (a response body finishing its load, say). The
   * editable raw message is not part of this DTO: the UI asks for it with `intercept.getRaw` and
   * refetches when the revision it holds is older than this one.
   */
  rev: number;
  /** Why the body is not in the raw message: still loading, streaming, or not provided by Chrome. */
  bodyUnavailable?: string;
  /** A 3xx with Location: Chrome follows the original redirect. */
  redirect: boolean;
  notes: string[];
  /** Original Set-Cookie lines, read-only: Chrome stored them before the pause. */
  setCookies: string[];
  /** An endless body: an unedited forward fails the request instead of continuing it. */
  streaming: boolean;
  /** Another UI surface holds an unsent edit of this item. */
  hasDraft: boolean;
  /** How Chrome initiated this request, when observed. */
  initiator?: RequestInitiator;
};

/** The raw message of one paused item, sent on request. */
export type RawTextDto = {
  id: string;
  rev: number;
  /**
   * Editable raw message. A body the editor can't hold is shown as a `[body unavailable: …]`
   * placeholder; leaving it unchanged forwards the original body.
   */
  raw: string;
  /** Set when the body was left out of `raw` because it is too large for the editor. */
  tooLarge?: string;
};

/** The light queue (no raw messages). `total` is set when `queue` is only the first rows (popup). */
export type InterceptSnapshotDto = {
  state: InterceptStateDto;
  queue: PausedItemDto[];
  total?: number;
};

/** What changed in the queue since the previous version a port was sent. */
export type InterceptDeltaDto = {
  state: InterceptStateDto;
  /** New or changed items, in queue order; an unknown id is appended. */
  upserts: PausedItemDto[];
  removed: string[];
  /** Ids (not in `upserts`) whose `hasDraft` became true or false for this port. */
  draftOn: string[];
  draftOff: string[];
};

export type ForwardResultDto = { id: string; ok: boolean; warnings: string[]; error?: string };

export type RepeaterResultDto = {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: Header[];
  body?: Body;
  timings: { sentAt: number; ms: number };
  size: number;
  warnings: string[];
  error?: string;
};

/** What the toolbar icon does when clicked. */
export const ICON_ACTIONS = ["popup", "sidepanel", "dashboard"] as const;
export type IconAction = (typeof ICON_ACTIONS)[number];

/** Where a UI page is hosted; sent as `hello` so the background knows who is connected. */
export const SURFACES = ["dashboard", "sidepanel", "popup"] as const;
export type Surface = (typeof SURFACES)[number];

export type UiSettingsDto = { iconAction: IconAction; responsibleUseAcked: boolean };

export type PluginErrorDto = {
  pluginId: string;
  message: string;
  at: number;
};
