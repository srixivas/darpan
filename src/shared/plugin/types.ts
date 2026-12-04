import type { Header } from "../http/types";

export const PLUGIN_API_VERSION = 1;

export type PluginStage = "request" | "response";

/** Read-only snapshot of a paused request or response passed to a plugin hook. */
export type PauseTransformInput = {
  id: string;
  stage: PluginStage;
  url: string;
  method: string;
  resourceType: string;
  headers: readonly Header[];
  /** Base64-encoded body when present and available. */
  bodyBase64?: string;
  /** Response stage only. */
  status?: number;
  /** Response stage only. */
  statusText?: string;
};

/** Optional edits returned by a plugin hook; null/undefined means no change. */
export type PauseTransformResult = {
  method?: string;
  url?: string;
  headers?: Header[];
  /** Base64-encoded replacement body. */
  bodyBase64?: string;
};

/** Minimal structural subset of AbortSignal so src/shared remains DOM-free. */
export interface PluginAbortSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

export type PluginHookContext = {
  signal: PluginAbortSignal;
};

export interface DarpanPlugin {
  readonly id: string;
  /** Must equal PLUGIN_API_VERSION of the core the plugin is built into. */
  readonly apiVersion: number;
  readonly name: string;
  onPauseTransform?: (
    input: PauseTransformInput,
    ctx: PluginHookContext,
  ) => Promise<PauseTransformResult | null | undefined> | PauseTransformResult | null | undefined;
}
