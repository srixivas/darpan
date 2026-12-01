import type { Collector } from "../capture/types";
import type { Cdp, CdpTarget } from "../session/cdp";
import type { Scope } from "../../shared/filter/scope";
import type { HttpRequest } from "../../shared/http";

export type PausedItem = {
  /** `${sessionId ?? "root"}:${fetchRequestId}`, unique across sessions. */
  id: string;
  fetchRequestId: string;
  networkId?: string;
  target: CdpTarget;
  request: HttpRequest;
  resourceType: string;
  pausedAt: number;
};

export type InterceptState = { requests: boolean; scope: Scope };

export type ForwardResult = { id: string; ok: boolean; warnings: string[]; error?: string };

/** Minimal record of a pause, enough to release it from a restarted service worker. */
export type PausedRecord = { fetchRequestId: string; sessionId?: string; tabId: number };

/** chrome.storage.session in prod. */
export interface PausedStore {
  load(): Promise<PausedRecord[]>;
  save(items: PausedRecord[]): Promise<void>;
}

export interface InterceptEngine {
  getState(): InterceptState;
  queue(): readonly PausedItem[];
  setEnabled(requests: boolean): Promise<void>;
  setScope(scope: Scope): Promise<void>;
  forward(id: string, editedRaw?: string): Promise<ForwardResult>;
  drop(id: string): Promise<ForwardResult>;
  /** One result per id, in order; never rejects. */
  forwardMany(ids: string[]): Promise<ForwardResult[]>;
  dropMany(ids: string[]): Promise<ForwardResult[]>;
  /** Continue everything, then disable request interception. */
  forwardAll(): Promise<void>;
  /** Continue everything without changing the enabled state. */
  releaseAll(reason: string): Promise<void>;
  /**
   * Releases pauses left by a previous service-worker lifetime on the restored tab, then clears
   * them from the store. Runs at most once; setEnabled(true) runs it first if it has not run yet.
   */
  recover(tabId: number): Promise<void>;
  onChange(l: () => void): () => void;
  childExtras(child: { sessionId: string; type: string }): Array<{
    method: "Fetch.enable";
    params: object;
  }>;
}

export type InterceptDeps = {
  cdp: Cdp;
  tabId(): number | null;
  sessions(): Array<{ target: CdpTarget; type: string }>;
  store: PausedStore;
  collector: Pick<Collector, "markIntercept">;
  badge: (count: number) => void;
  now(): number;
  /** Failures nobody awaits. Gets the CDP method and error only, never request contents. */
  log?: (msg: string, err: unknown) => void;
};
