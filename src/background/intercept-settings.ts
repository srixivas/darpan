import type { Scope } from "../shared/filter/scope";
import { isScope } from "../shared/filter/scope-guard";

export type Toggles = { requests: boolean; responses: boolean };

/** User settings kept across browser restarts (chrome.storage.local in prod); loads unvalidated. */
export interface InterceptSettings {
  load(): Promise<{ scope: unknown; toggles: unknown }>;
  saveScope(scope: Scope): Promise<void>;
  saveToggles(toggles: Toggles): Promise<void>;
}

/** What the user asked for, persisted. The engine follows it only while a tab and a UI exist. */
export interface Wish {
  get(): Toggles;
  set(next: Toggles): void;
  saveScope(scope: Scope): void;
  /**
   * Reads the stored settings once. Values the UI already changed win; a stored scope is handed
   * to `applyScope`. Malformed values are ignored.
   */
  load(applyScope: (scope: Scope) => Promise<void>): Promise<void>;
  onChange(l: () => void): () => void;
}

const isToggles = (v: unknown): v is Toggles =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Toggles).requests === "boolean" &&
  typeof (v as Toggles).responses === "boolean";

export function createWish(
  settings: InterceptSettings,
  log: (msg: string, err: unknown) => void,
): Wish {
  let wanted: Toggles = { requests: false, responses: false };
  // A UI choice made before the load must not be overwritten by it.
  const touched = { toggles: false, scope: false };
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((l) => l());

  return {
    get: () => wanted,
    set(next) {
      wanted = { ...next };
      touched.toggles = true;
      settings.saveToggles({ ...next }).catch((err: unknown) => log("saving toggles failed", err));
      notify();
    },
    saveScope(scope) {
      touched.scope = true;
      settings.saveScope(scope).catch((err: unknown) => log("saving scope failed", err));
    },
    async load(applyScope) {
      const got = await settings.load().catch((err: unknown) => {
        log("loading settings failed", err);
        return { scope: undefined, toggles: undefined };
      });
      if (!touched.scope && isScope(got.scope)) await applyScope(got.scope);
      if (!touched.toggles && isToggles(got.toggles)) {
        wanted = { requests: got.toggles.requests, responses: got.toggles.responses };
        notify();
      }
    },
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
