import { type ResponseMode } from "../shared/dto";
import type { Scope } from "../shared/filter/scope";
import { isScope } from "../shared/filter/scope-guard";
import { normalizeStartupToggles } from "../shared/intercept/startup";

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
  /** Ephemeral per-browser-session flag (chrome.storage.session in prod). */
  loadResumeBanner?(): Promise<boolean>;
  saveResumeBanner?(show: boolean): Promise<void>;
  /** Returns true if session storage survived (SW restart), false on fresh browser startup. */
  checkAndMarkSessionAlive?(): Promise<boolean>;
}

/** What the user asked for, persisted. The engine follows it only while a tab and a UI exist. */
export interface Wish {
  get(): ResolvedToggles;
  resumeBanner(): boolean;
  set(next: Toggles): void;
  dismissResumeBanner(): void;
  onBrowserStartup(): void;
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

function normalize(t: Toggles): ResolvedToggles {
  const norm = normalizeStartupToggles(t, false);
  return { requests: norm.requests, responses: norm.responses, responseMode: norm.responseMode };
}

export function createWish(
  settings: InterceptSettings,
  log: (msg: string, err: unknown) => void,
): Wish {
  let wanted: ResolvedToggles = { requests: false, responses: false, responseMode: "marked" };
  let showResumeBanner = false;
  let browserStartup = false;
  let hasLoaded = false;
  // A UI choice made before the load must not be overwritten by it.
  const touched = { toggles: false, scope: false };
  let storedScope = false;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((l) => l());

  const persistBanner = (show: boolean): void => {
    settings
      .saveResumeBanner?.(show)
      .catch((err: unknown) => log("saving resume banner failed", err));
  };

  return {
    get: () => wanted,
    resumeBanner: () => showResumeBanner,
    set(next) {
      wanted = normalize(next);
      touched.toggles = true;
      settings
        .saveToggles({ ...wanted })
        .catch((err: unknown) => log("saving toggles failed", err));
      if (next.requests && showResumeBanner) {
        showResumeBanner = false;
        persistBanner(false);
      }
      notify();
    },
    dismissResumeBanner() {
      if (!showResumeBanner) return;
      showResumeBanner = false;
      persistBanner(false);
      notify();
    },
    onBrowserStartup() {
      browserStartup = true;
      if (!hasLoaded || touched.toggles || !wanted.requests) return;
      wanted = { ...wanted, requests: false };
      showResumeBanner = true;
      settings
        .saveToggles({ ...wanted })
        .catch((err: unknown) => log("saving toggles failed", err));
      persistBanner(true);
      notify();
    },
    saveScope(scope) {
      touched.scope = true;
      storedScope = true;
      settings.saveScope(scope).catch((err: unknown) => log("saving scope failed", err));
    },
    hasStoredScope: () => storedScope,
    async load(applyScope) {
      const [got, sessionBanner, sessionAlive] = await Promise.all([
        settings.load().catch((err: unknown) => {
          log("loading settings failed", err);
          return { scope: undefined, toggles: undefined };
        }),
        settings.loadResumeBanner?.().catch((err: unknown) => {
          log("loading resume banner failed", err);
          return false;
        }) ?? Promise.resolve(false),
        settings.checkAndMarkSessionAlive?.().catch((err: unknown) => {
          log("checking session alive failed", err);
          return true;
        }) ?? Promise.resolve(true),
      ]);
      if (isScope(got.scope)) {
        storedScope = true;
        if (!touched.scope) await applyScope(got.scope);
      }
      hasLoaded = true;
      if (touched.toggles) {
        notify();
        return;
      }
      const isStartup = browserStartup || !sessionAlive;
      const norm = normalizeStartupToggles(got.toggles, isStartup);
      wanted = {
        requests: norm.requests,
        responses: norm.responses,
        responseMode: norm.responseMode,
      };
      if (isStartup) {
        showResumeBanner = norm.resumeBanner;
        if (norm.resumeBanner) {
          settings
            .saveToggles({ ...wanted })
            .catch((err: unknown) => log("saving toggles failed", err));
          persistBanner(true);
        } else if (sessionBanner) {
          persistBanner(false);
        }
      } else {
        showResumeBanner = sessionBanner;
      }
      notify();
    },
    onChange(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
