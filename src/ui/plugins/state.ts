import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { PluginErrorDto } from "../../shared/dto";

const MAX_UI_ERRORS = 20;
const MAX_ERROR_CHARS = 500;

const bgPluginErrors = signal<readonly PluginErrorDto[]>([]);
const uiPluginErrors = signal<readonly PluginErrorDto[]>([]);

export const pluginErrors: ReadonlySignal<readonly PluginErrorDto[]> = computed(() => [
  ...bgPluginErrors.value,
  ...uiPluginErrors.value,
]);

function formatPluginErrorMessage(err: unknown): string {
  let text: string;
  try {
    text = err instanceof Error ? err.message : String(err);
  } catch {
    text = "unprintable error";
  }
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text;
}

export function setBgPluginErrors(errors: readonly PluginErrorDto[]): void {
  bgPluginErrors.value = errors;
}

export function recordUiPluginError(pluginId: string, err: unknown, now = Date.now()): void {
  const next: PluginErrorDto = {
    pluginId,
    message: formatPluginErrorMessage(err),
    at: now,
  };
  const combined = [...uiPluginErrors.value, next];
  uiPluginErrors.value =
    combined.length > MAX_UI_ERRORS ? combined.slice(combined.length - MAX_UI_ERRORS) : combined;
}

export function dismissUiPluginErrors(): void {
  if (uiPluginErrors.value.length > 0) {
    uiPluginErrors.value = [];
  }
}
