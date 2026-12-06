import type { Protocol } from "devtools-protocol";
import type { RequestsPhase, ResponseMode } from "../../shared/dto";
import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { Scope } from "../../shared/filter/scope";
import type { HttpRequest, HttpResponse } from "../../shared/http";
import type { RequestInitiator } from "../../shared/initiator";
import type { PauseTransformResult } from "../../shared/plugin/types";
import type { PluginHost } from "../plugins/host";

export type Stage = "request" | "response";

export type PausedItem = {
  /** `${sessionId ?? "root"}:${fetchRequestId}`, plus `:response` at the response stage. */
  id: string;
  stage: Stage;
  fetchRequestId: string;
  networkId?: string;
  target: CdpTarget;
  request: HttpRequest;
  resourceType: string;
  pausedAt: number;
  /** Response stage only: status, Fetch responseHeaders and the decoded body once loaded. */
  response?: HttpResponse;
  /** A 3xx with Location: Chrome follows the original redirect, so it is not editable as a 3xx. */
  redirect?: boolean;
  /** Caveats the UI should show next to the item. */
  notes?: string[];
  /** Original Set-Cookie lines from ExtraInfo, read-only context (already stored by Chrome). */
  setCookies?: string[];
  /**
   * A body read is stuck on this pause (e.g. an endless stream). Only fulfillRequest or failRequest
   * can end it now (P3b Q7): every unedited release fails it instead of continuing.
   */
  mustTerminate?: boolean;
  /** A body read is running; until it completes the pause is persisted as `terminate`. */
  readPending?: boolean;
  /**
   * The body was taken as a stream (compressed, decoded size unknown). That is one-way: Chrome
   * rejects continueResponse afterwards, so every release fulfils `taken` (the decoded body) and a
   * restarted worker fails the pause instead of continuing it. Never sent to the UI.
   */
  streamTaken?: true;
  /** The decoded bytes of a taken stream, held in the worker to fulfil with. */
  taken?: Uint8Array;
  /** How Chrome initiated this request, when correlated from capture. */
  initiator?: RequestInitiator;
  /** Edits applied by a registered plugin on pause. */
  pluginTransform?: PauseTransformResult;
};

export type InterceptState = {
  /** Requests are being paused right now: phase "on" or "disabling". */
  requests: boolean;
  requestsPhase: RequestsPhase;
  /** Grows with every state change; a snapshot older than one already shown is stale. */
  seq: number;
  /** Frames or workers Fetch could not be enabled on while the root is; they are not intercepted. */
  uncovered: number;
  /** Why the last enable failed; cleared by the next toggle. */
  requestsError?: string;
  responses: boolean;
  responseMode: ResponseMode;
  scope: Scope;
  /** Pauses continued unqueued because the queue was full, since it was last empty. */
  overflow: number;
  /** Set by the binding when interception stopped because no UI was open; not by the engine. */
  notice?: string;
  /** Set by the binding when requests were reset on browser startup; cleared on resume/dismiss. */
  resumeBanner?: boolean;
};

export type ForwardResult = { id: string; ok: boolean; warnings: string[]; error?: string };

/** Minimal record of a pause, enough to release it from a restarted service worker. */
export type PausedRecord = {
  fetchRequestId: string;
  sessionId?: string;
  tabId: number;
  /** Absent means "request". */
  stage?: "response";
  /** Release with failRequest (see PausedItem.mustTerminate). */
  terminate?: true;
};

/** chrome.storage.session in prod. */
export interface PausedStore {
  load(): Promise<PausedRecord[]>;
  save(items: PausedRecord[]): Promise<void>;
}

export interface InterceptEngine {
  getState(): InterceptState;
  queue(): readonly PausedItem[];
  setEnabled(requests: boolean): Promise<void>;
  /** Synchronously stops queuing new request pauses (they are continued) until the next setEnabled(true). */
  stopQueuing(): void;
  /** Configure response interception (`true` -> "all", `false` -> "off", or explicit `mode`). */
  setResponses(enabled: boolean, mode?: ResponseMode): Promise<void>;
  setScope(scope: Scope): Promise<void>;
  /**
   * Request stage: continue, edited or not; `interceptResponse` pauses this request's response too.
   * Response stage: fulfil with the edited response, or continue it unmodified.
   */
  forward(
    id: string,
    editedRaw?: string,
    opts?: { interceptResponse?: boolean },
  ): Promise<ForwardResult>;
  /** Fails the request (either stage) as blocked by client. */
  drop(id: string): Promise<ForwardResult>;
  /** One result per id, in order; never rejects. */
  forwardMany(ids: string[]): Promise<ForwardResult[]>;
  dropMany(ids: string[]): Promise<ForwardResult[]>;
  /** Continue everything (both stages), then disable request interception. */
  forwardAll(): Promise<void>;
  /** Continue everything without changing the enabled state; waits for releases in flight. */
  releaseAll(): Promise<void>;
  /**
   * Releases pauses left by a previous service-worker lifetime on the restored tab, then clears
   * them from the store. Runs at most once; setEnabled(true) runs it first if it has not run yet.
   */
  recover(tabId: number): Promise<void>;
  onChange(l: () => void): () => void;
  /**
   * Records whether a UI surface (`owner`, opaque) holds an unsent edit of a queued item, so the
   * others can warn before forwarding the original. Cleared when the item leaves the queue.
   */
  setDraft(id: string, owner: object, edited: boolean): void;
  /** Whether an item has a draft in any surface other than `excluding`, when supplied. */
  hasDraft(id: string, excluding?: object): boolean;
  /** Forgets every draft mark of a surface that went away. */
  forgetDrafts(owner: object): void;
  childExtras(child: { sessionId: string; type: string }): Array<{
    method: "Fetch.enable";
    params: object;
  }>;
}

export type FetchPauseHandler = (
  target: CdpTarget,
  event: Protocol.Fetch.RequestPausedEvent,
) => void;

export type InterceptFetchBridge = {
  onPaused(handler: FetchPauseHandler): void;
  /**
   * `strict`: reject when the root session's Fetch.enable fails, and report the ids of attached
   * children that failed (best effort: they stay uncovered, the enable still succeeds).
   */
  sync(patterns: Protocol.Fetch.RequestPattern[], opts?: { strict?: boolean }): Promise<string[]>;
  reapply(): Promise<void>;
  disable(targets: CdpTarget[]): Promise<void>;
};

export type InterceptDeps = {
  cdp: Cdp;
  tabId(): number | null;
  sessions(): Array<{ target: CdpTarget; type: string }>;
  store: PausedStore;
  collector: Pick<
    Collector,
    "markIntercept" | "pendingResponseExtra" | "initiatorFor" | "onInitiator"
  >;
  badge: (count: number) => void;
  now(): number;
  fetch?: InterceptFetchBridge;
  /** Most pauses held at once (default 500); past it new pauses are continued at once. */
  maxQueue?: number;
  /** Shortest time between two writes of the paused queue to the store (tests use 0). */
  writeIntervalMs?: number;
  /** Failures nobody awaits. Gets the CDP method and error only, never request/response contents. */
  log?: (msg: string, err: unknown) => void;
  /** Optional plugin host for pause-time transforms. */
  plugins?: Pick<PluginHost, "hasPlugins" | "transformPause">;
};
