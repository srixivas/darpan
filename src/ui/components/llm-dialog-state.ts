import { buildPrompt, type BuiltPrompt } from "../../shared/llm";
import type { CredentialRules } from "../../shared/credentials";
import type { LlmSource } from "./llm-source";

export type LlmDraft = { question: string; includeSecrets: boolean };

/** Every dialog opens redacted and with no question; the draft lives in component state only. */
export const freshDraft = (): LlmDraft => ({ question: "", includeSecrets: false });

/** The one text the preview shows and the clipboard receives. */
export function previewPrompt(
  source: Extract<LlmSource, { ok: true }>,
  draft: LlmDraft,
  rules: CredentialRules,
): BuiltPrompt {
  return buildPrompt({
    exchanges: source.exchanges,
    question: draft.question,
    includeSecrets: draft.includeSecrets,
    rules,
  });
}
