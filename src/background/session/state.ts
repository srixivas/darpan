import type { DetachReason } from "../../shared/dto";

export type ContextType = "page" | "iframe" | "worker" | "service_worker" | "other";

export type ChildTarget = { sessionId: string; type: string; url: string };

export type SessionState =
  | { kind: "detached"; reason?: DetachReason; tabId?: number }
  | { kind: "attaching"; tabId: number }
  | { kind: "attached"; tabId: number; title: string; url: string; children: ChildTarget[] }
  | { kind: "error"; tabId?: number; message: string };

export interface AttachApi {
  attach(tabId: number): Promise<void>;
  detach(tabId: number): Promise<void>;
}

/** Persists which tab we own, so a restarted service worker can pick it up (chrome.storage.session in prod). */
export interface SessionStore {
  load(): Promise<{ tabId: number } | null>;
  save(rec: { tabId: number } | null): Promise<void>;
}

/** Tab lifecycle events the debugger does not explain: a swapped-in tab id and a discarded tab. */
export interface TabEvents {
  onReplaced(l: (addedTabId: number, removedTabId: number) => void): () => void;
  onDiscarded(l: (tabId: number) => void): () => void;
  /** Whether the tab is a discarded shell right now. */
  isDiscarded(tabId: number): Promise<boolean>;
}

export interface TabInfo {
  get(tabId: number): Promise<{ title: string; url: string } | null>;
}

export function isRestrictedMessage(message: string): boolean {
  return message.includes("chrome://") || message.includes("Cannot access");
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
