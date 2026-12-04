import type { LlmExchange } from "../../shared/llm";

/** What an entry point hands the shared "Copy for LLM" action; read at click time. */
export type LlmSource =
  { ok: true; exchanges: LlmExchange[]; note?: string } | { ok: false; error: string };
