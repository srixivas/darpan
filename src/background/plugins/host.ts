import type { PluginErrorDto } from "../../shared/dto";
import type {
  DarpanPlugin,
  PauseTransformInput,
  PauseTransformResult,
} from "../../shared/plugin/types";
import { validatePluginResult } from "../../shared/plugin/validate";

export const DEFAULT_PLUGIN_TIMEOUT_MS = 250;
const DEFAULT_MAX_ERRORS = 20;

export interface PluginHost {
  readonly hasPlugins: boolean;
  transformPause(input: PauseTransformInput): Promise<PauseTransformResult | null>;
  errors(): readonly PluginErrorDto[];
  dismissErrors(): void;
  onErrors(listener: () => void): () => void;
}

export type PluginHostOptions = {
  timeoutMs?: number;
  maxErrors?: number;
  now?: () => number;
};

const TIMEOUT_SENTINEL = Symbol("plugin-timeout");

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
  plugin: DarpanPlugin,
  input: PauseTransformInput,
  timeoutMs: number,
): Promise<unknown> {
  const hook = plugin.onPauseTransform;
  if (!hook) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
    timer = setTimeout(() => {
      controller.abort(new Error(`timed out after ${timeoutMs}ms`));
      resolve(TIMEOUT_SENTINEL);
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([
      Promise.resolve().then(() => hook(input, { signal: controller.signal })),
      timeoutPromise,
    ]);
    if (res === TIMEOUT_SENTINEL) {
      throw new Error(`timed out after ${timeoutMs}ms`);
    }
    return res;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Hosts registered plugins with a hard per-hook timeout and UI-surfaced error reporting. */
export function createPluginHost(
  plugins: readonly DarpanPlugin[],
  opts: PluginHostOptions = {},
): PluginHost {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PLUGIN_TIMEOUT_MS;
  const maxErrors = opts.maxErrors ?? DEFAULT_MAX_ERRORS;
  const now = opts.now ?? (() => Date.now());
  const errorList: PluginErrorDto[] = [];
  const listeners = new Set<() => void>();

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

  async function transformPause(input: PauseTransformInput): Promise<PauseTransformResult | null> {
    if (plugins.length === 0) return null;

    let currentInput = input;
    let accumulated: PauseTransformResult | null = null;

    for (const plugin of plugins) {
      if (!plugin.onPauseTransform) continue;
      let raw: unknown;
      try {
        raw = await runWithTimeout(plugin, currentInput, timeoutMs);
      } catch (err) {
        recordError(plugin.id, errorMessage(err));
        continue;
      }
      const validated = validatePluginResult(raw);
      if (!validated.ok) {
        recordError(plugin.id, `invalid result: ${validated.error}`);
        continue;
      }
      if (validated.value === null || Object.keys(validated.value).length === 0) continue;
      accumulated = mergeResult(accumulated, validated.value);
      currentInput = mergeInput(currentInput, validated.value);
    }

    return accumulated;
  }

  return {
    hasPlugins: plugins.length > 0,
    transformPause,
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
