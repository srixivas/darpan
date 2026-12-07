import { anthropic } from "./anthropic";
import { gemini } from "./gemini";
import { local } from "./local";
import { openai } from "./openai";
import { openrouter } from "./openrouter";
import type { AiProvider, ProviderGroup } from "./types";

export const PROVIDER_IDS = ["anthropic", "openai", "gemini", "openrouter", "local"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/**
 * Every shipped provider. To add one, write an adapter (OpenAI-compatible servers only need
 * `openAiCompatibleProvider`), list it here and add its origins to the manifest's
 * `optional_host_permissions` and the hygiene allowlist.
 */
export const PROVIDERS: Readonly<Record<ProviderId, AiProvider>> = {
  anthropic,
  openai,
  gemini,
  openrouter,
  local,
};

export const PROVIDER_GROUPS: readonly { id: ProviderGroup; label: string }[] = [
  { id: "cloud", label: "Cloud" },
  { id: "router", label: "Router" },
  { id: "local", label: "Local" },
];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

export function getProvider(id: string): AiProvider | null {
  return isProviderId(id) ? PROVIDERS[id] : null;
}

export function providersInGroup(group: ProviderGroup): readonly ProviderId[] {
  return PROVIDER_IDS.filter((id) => PROVIDERS[id].group === group);
}

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export function isValidModel(model: string): boolean {
  return MODEL_RE.test(model) && !model.includes("..");
}
