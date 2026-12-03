import { RESPONSE_MODES, type ResponseMode } from "../shared/dto";
import type { Scope } from "../shared/filter/scope";
import { isScope } from "../shared/filter/scope-guard";

export type Toggles = { requests: boolean; responses: boolean; responseMode?: ResponseMode };
export type ResolvedToggles = {
  requests: boolean;
  responses: boolean;
  responseMode: ResponseMode;
};

/** User settings kept across browser restarts (chrome.storage.local in prod); loads unvalidated. */
export interface InterceptSettings {
  load(): Promise<{ scope: unknown; toggles: unknown }>;
  saveScope(scope: Scope): Promise<void>;
  saveToggles(toggles: Toggles): Promise<void>;
}

/** What the user asked for, persisted. The engine follows it only while a tab and a UI exist. */
export interface Wish {
  get(): ResolvedToggles;
  set(next: Toggles): void;
  saveScope(scope: Scope): void;
  /** True when a valid scope was loaded from storage or saved in this session. */
  hasStoredScope(): boolean;
  /**
   * Reads the stored settings once. Values the UI already changed win; a stored scope is handed
   * to `applyScope`. Malformed values are ignored.
   */
  load(applyScope: (scope: Scope) => Promise<void>): Promise<void>;
  onChange(l: () => void): () => void;
}

const isResponseMode = (v: unknown): v is ResponseMode =>
  typeof v === "string" && RESPONSE_MODES.some((m) => m === v);

const isToggles = (v: unknown): v is Toggles =>
  typeof v === "object" &&
  v !== null &&
  typeof (v as Toggles).requests === "boolean" &&
  typeof (v as Toggles).responses === "boolean" &&
  ((v as Toggles).responseMode === undefined || isResponseMode((v as Toggles).responseMode));

function normalize(t: Toggles): ResolvedToggles {
  const responseMode = t.responseMode ?? (t.responses ? "all" : "marked");
  return { requests: t.requests, responses: responseMode === "all", responseMode };
}

export function createWish(
  settings: InterceptSettings,
  log: (msg: string, err: unknown) => void,
): Wish {
  let wanted: ResolvedToggles = { requests: false, responses: false, responseMode: "marked" };
  // A UI choice made before the load must not be overwritten by it.
  const touched = { toggles: false, scope: false };
  let storedScope = false;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((l) => l());

  return {
    get: () => wanted,
    set(next) {
      wanted = normalize(next);
      touched.toggles = true;
      settings
        .saveToggles({ ...wanted })
        .catch((err: unknown) => log("saving toggles failed", err));
      notify();
    },
    saveScope(scope) {
      touched.scope = true;
      storedScope = true;
      settings.saveScope(scope).catch((err: unknown) => log("saving scope failed", err));
    },
    hasStoredScope: () => storedScope,
    async load(applyScope) {
      const got = await settings.load().catch((err: unknown) => {
        log("loading settings failed", err);
        return { scope: undefined, toggles: undefined };
      });
      if (isScope(got.scope)) {
        storedScope = true;
        if (!touched.scope) await applyScope(got.scope);
      }
      if (!touched.toggles && isToggles(got.toggles)) {
        wanted = normalize(got.toggles);
        notify();
      }
    },
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
