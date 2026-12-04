import type { PluginErrorDto } from "../../shared/dto";
import type {
  DarpanPlugin,
  PauseTransformInput,
  PauseTransformResult,
} from "../../shared/plugin/types";
import { PLUGIN_API_VERSION } from "../../shared/plugin/types";
import { validatePluginResult } from "../../shared/plugin/validate";

export const DEFAULT_PLUGIN_TIMEOUT_MS = 250;
export const DEFAULT_TOTAL_TIMEOUT_MS = 500;
export const DEFAULT_MAX_FAILURES = 3;
const DEFAULT_MAX_ERRORS = 20;
const MAX_ERROR_CHARS = 500;

export interface PluginHost {
  readonly hasPlugins: boolean;
  transformPause(input: PauseTransformInput): Promise<PauseTransformResult | null>;
  /** Cancels in-flight hooks (all, or those whose pause id matches); they resolve with what they had. */
  abortInFlight(match?: (id: string) => boolean): void;
  errors(): readonly PluginErrorDto[];
  dismissErrors(): void;
  onErrors(listener: () => void): () => void;
}

export type PluginHostOptions = {
  /** Per-hook limit. */
  timeoutMs?: number;
  /** Limit across all plugins for one pause; later plugins are skipped once it is spent. */
  totalTimeoutMs?: number;
  /** Consecutive failures after which a plugin is disabled for the session. */
  maxFailures?: number;
  maxErrors?: number;
  now?: () => number;
};

const TIMEOUT_SENTINEL = Symbol("plugin-timeout");
const ABORT_SENTINEL = Symbol("plugin-abort");

function errorMessage(err: unknown): string {
  let text: string;
  try {
    text = err instanceof Error ? err.message : String(err);
  } catch {
    text = "unprintable error";
  }
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text;
}

function mergeInput(input: PauseTransformInput, edit: PauseTransformResult): PauseTransformInput {
  return {
    ...input,
    ...(edit.method !== undefined && { method: edit.method }),
    ...(edit.url !== undefined && { url: edit.url }),
    ...(edit.headers !== undefined && { headers: edit.headers }),
    ...(edit.bodyBase64 !== undefined && { bodyBase64: edit.bodyBase64 }),
  };
}

function mergeResult(
  acc: PauseTransformResult | null,
  edit: PauseTransformResult,
): PauseTransformResult {
  const next: PauseTransformResult = acc ? { ...acc } : {};
  if (edit.method !== undefined) next.method = edit.method;
  if (edit.url !== undefined) next.url = edit.url;
  if (edit.headers !== undefined) next.headers = edit.headers;
  if (edit.bodyBase64 !== undefined) next.bodyBase64 = edit.bodyBase64;
  return next;
}

async function runWithTimeout(
  hook: NonNullable<DarpanPlugin["onPauseTransform"]>,
  input: PauseTransformInput,
  timeoutMs: number,
  controller: AbortController,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMEOUT_SENTINEL);
      controller.abort(new Error(`timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  const abortPromise = new Promise<typeof ABORT_SENTINEL>((resolve) => {
    controller.signal.addEventListener("abort", () => resolve(ABORT_SENTINEL), { once: true });
  });
  try {
    const res = await Promise.race([
      Promise.resolve().then(() => hook(input, { signal: controller.signal })),
      timeoutPromise,
      abortPromise,
    ]);
    if (res === TIMEOUT_SENTINEL) throw new Error(`timed out after ${timeoutMs}ms`);
    return res;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type InFlight = { id: string; abort(): void };

/** Hosts registered plugins with a hard per-hook timeout and UI-surfaced error reporting. */
export function createPluginHost(
  registered: readonly DarpanPlugin[],
  opts: PluginHostOptions = {},
): PluginHost {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PLUGIN_TIMEOUT_MS;
  const totalMs = opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const maxFailures = opts.maxFailures ?? DEFAULT_MAX_FAILURES;
  const maxErrors = opts.maxErrors ?? DEFAULT_MAX_ERRORS;
  const now = opts.now ?? (() => Date.now());
  const errorList: PluginErrorDto[] = [];
  const listeners = new Set<() => void>();
  const inFlight = new Set<InFlight>();
  const failures = new Map<string, number>();
  const disabled = new Set<string>();

  function notify(): void {
    for (const l of listeners) l();
  }

  function recordError(pluginId: string, message: string): void {
    errorList.push({ pluginId, message, at: now() });
    if (errorList.length > maxErrors) {
      errorList.splice(0, errorList.length - maxErrors);
    }
    notify();
  }

  const plugins = registered.filter((p) => {
    if (p.apiVersion === PLUGIN_API_VERSION) return true;
    recordError(
      String(p.id),
      `rejected: plugin API version ${String(p.apiVersion)}, host expects ${PLUGIN_API_VERSION}`,
    );
    return false;
  });

  function fail(pluginId: string, message: string): void {
    recordError(pluginId, message);
    const count = (failures.get(pluginId) ?? 0) + 1;
    failures.set(pluginId, count);
    if (count >= maxFailures && !disabled.has(pluginId)) {
      disabled.add(pluginId);
      recordError(pluginId, `disabled for this session after ${count} consecutive failures`);
    }
  }

  async function transformPause(input: PauseTransformInput): Promise<PauseTransformResult | null> {
    let currentInput = input;
    let accumulated: PauseTransformResult | null = null;
    let current: AbortController | undefined;
    let aborted = false;
    const handle: InFlight = {
      id: input.id,
      abort() {
        aborted = true;
        current?.abort(new Error("released"));
      },
    };
    const startedAt = Date.now();
    inFlight.add(handle);
    try {
      for (const plugin of plugins) {
        const hook = plugin.onPauseTransform;
        if (!hook || disabled.has(plugin.id)) continue;
        if (aborted) break;
        const remaining = totalMs - (Date.now() - startedAt);
        if (remaining <= 0) {
          recordError(plugin.id, `skipped: total plugin time of ${totalMs}ms was spent`);
          break;
        }
        current = new AbortController();
        try {
          const raw = await runWithTimeout(
            hook,
            currentInput,
            Math.min(timeoutMs, remaining),
            current,
          );
          if (raw === ABORT_SENTINEL) break;
          // Validation reads the plugin's object, which may throw; that is a failure like any other.
          const validated = validatePluginResult(raw);
          if (!validated.ok) {
            fail(plugin.id, `invalid result: ${validated.error}`);
            continue;
          }
          failures.set(plugin.id, 0);
          if (validated.value === null || Object.keys(validated.value).length === 0) continue;
          accumulated = mergeResult(accumulated, validated.value);
          currentInput = mergeInput(currentInput, validated.value);
        } catch (err) {
          fail(plugin.id, errorMessage(err));
        }
      }
    } finally {
      inFlight.delete(handle);
    }
    return accumulated;
  }

  return {
    hasPlugins: plugins.length > 0,
    transformPause,
    abortInFlight(match) {
      for (const h of [...inFlight]) if (!match || match(h.id)) h.abort();
    },
    errors: () => [...errorList],
    dismissErrors() {
      if (errorList.length === 0) return;
      errorList.length = 0;
      notify();
    },
    onErrors(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
