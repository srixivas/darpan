import type { CredentialRules } from "../../src/shared/credentials";
import { buildPrompt, type LlmExchange } from "../../src/shared/llm";

/** Characters of prompt text the builder keeps; it states anything it cut. */
export const PROMPT_CHAR_CAP = 48_000;
/** Hard ceiling on the UTF-8 bytes sent; anything larger is refused, never sent. */
export const PROMPT_BYTE_CAP = 64 * 1024;
export const QUESTION_CHAR_CAP = 4_000;
export const MAX_EXCHANGES = 20;
export const MAX_OUTPUT_TOKENS = 2_048;

export type AiPromptInput = {
  exchanges: readonly LlmExchange[];
  question: string;
  rules?: CredentialRules;
};

export type AiPrompt =
  | {
      ok: true;
      /** Exactly the text the provider receives. */
      text: string;
      bytes: number;
      byteCap: number;
      maxOutputTokens: number;
      truncated: string[];
      secretCount: number;
    }
  | { ok: false; error: string };

/**
 * Builds the outgoing prompt. Redaction is not optional here: there is no input that includes
 * secrets, unlike the clipboard copy.
 */
export function buildAiPrompt(input: AiPromptInput): AiPrompt {
  if (input.exchanges.length === 0) return { ok: false, error: "Select at least one request" };
  if (input.exchanges.length > MAX_EXCHANGES) {
    return { ok: false, error: `Select at most ${MAX_EXCHANGES} requests` };
  }
  const question = input.question.trim();
  if (question === "") return { ok: false, error: "Type a question" };
  if (question.length > QUESTION_CHAR_CAP) {
    return { ok: false, error: `Question exceeds ${QUESTION_CHAR_CAP} characters` };
  }
  const built = buildPrompt({
    exchanges: input.exchanges,
    question,
    includeSecrets: false,
    cap: PROMPT_CHAR_CAP,
    ...(input.rules ? { rules: input.rules } : {}),
  });
  const bytes = new TextEncoder().encode(built.text).length;
  if (bytes > PROMPT_BYTE_CAP) {
    return {
      ok: false,
      error: `Prompt is ${bytes} bytes, which exceeds the ${PROMPT_BYTE_CAP} byte cap; select less`,
    };
  }
  return {
    ok: true,
    text: built.text,
    bytes,
    byteCap: PROMPT_BYTE_CAP,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    truncated: built.truncated,
    secretCount: built.secretCount,
  };
}
