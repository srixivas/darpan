import type { CredentialRules } from "../credentials";
import type { Header } from "../http/types";
import { createSecretMasker } from "./masker";
import { redactExchange } from "./redact-exchange";
import { renderBody } from "./render-body";
import type { LlmExchange } from "./types";

export const PROMPT_CHAR_CAP = 60_000;
const QUESTION_CHAR_CAP = 4_000;

export type BuildPromptOptions = {
  exchanges: readonly LlmExchange[];
  question: string;
  /** Per-copy opt-in; off unless the user ticks it. */
  includeSecrets?: boolean;
  rules?: CredentialRules;
  /** Total prompt cap in characters. */
  cap?: number;
};

export type BuiltPrompt = {
  /** Exactly what the preview shows and the clipboard receives. */
  text: string;
  cap: number;
  /** What was cut to fit, for the preview to state; empty when nothing was. */
  truncated: string[];
  secretsIncluded: boolean;
  /** Distinct secret values replaced by placeholders. */
  secretCount: number;
};

function headerLines(headers: readonly Header[], dropped: number): string[] {
  const lines = headers.map((h) => `${h.name}: ${h.value}`);
  if (dropped > 0) lines.push(`[${dropped} malformed header(s) omitted]`);
  return lines.length > 0 ? lines : ["(no headers)"];
}

function formatExchange(
  ex: LlmExchange,
  index: number,
  total: number,
  dropped: { request: number; response: number },
): string {
  const { request, response } = ex;
  const reqBody = renderBody(request.body);
  const out = [
    `=== Exchange ${index} of ${total} ===`,
    "--- Request ---",
    `${request.method} ${request.url} ${request.httpVersion}`,
    ...headerLines(request.headers, dropped.request),
    reqBody === null ? "[no request body]" : `\n${reqBody}`,
    "",
    "--- Response ---",
  ];
  if (!response) {
    out.push(ex.error ? `[no response: ${ex.error}]` : "[no response yet]");
  } else {
    const timing = ex.durationMs === undefined ? "" : `, ${Math.round(ex.durationMs)} ms`;
    const resBody = renderBody(response.body);
    out.push(
      `${response.httpVersion} ${response.status} ${response.statusText}${timing}`.trim(),
      ...headerLines(response.headers, dropped.response),
      resBody === null ? "[no response body]" : `\n${resBody}`,
    );
  }
  return out.join("\n");
}

const MARKER = (n: number, cap: number): string =>
  `\n[... prompt truncated: ${n} characters omitted to stay within ${cap}]`;

/**
 * Builds the prompt for an LLM from captured exchanges. Pure: nothing is mutated or logged. Secrets
 * become stable `<secret-N>` placeholders unless `includeSecrets` is set.
 */
export function buildPrompt(opts: BuildPromptOptions): BuiltPrompt {
  const cap = opts.cap ?? PROMPT_CHAR_CAP;
  const includeSecrets = opts.includeSecrets === true;
  const masker = createSecretMasker();
  const truncated: string[] = [];

  const header = [
    "Context: authorized security testing. Secrets are redacted: each <secret-N> stands for one",
    "hidden value, and the same placeholder always means the same value.",
  ];
  if (includeSecrets) {
    header[0] = "Context: authorized security testing. WARNING: secrets are included unredacted.";
    header.length = 1;
  }

  const sections = opts.exchanges.map((ex, i) => {
    const prepared = redactExchange(ex, includeSecrets ? null : masker.mask, opts.rules);
    return formatExchange(prepared.exchange, i + 1, opts.exchanges.length, prepared.droppedHeaders);
  });

  let question = opts.question.trim();
  if (question.length > QUESTION_CHAR_CAP) {
    truncated.push(`question cut to ${QUESTION_CHAR_CAP} characters`);
    question = question.slice(0, QUESTION_CHAR_CAP);
  }
  const tail = `\n\n=== Question ===\n${question === "" ? "(none)" : question}`;
  const joined = sections.join("\n\n");
  let body = `${header.join("\n")}\n\n${includeSecrets ? joined : masker.scrub(joined)}`;
  const room = Math.max(0, cap - tail.length - MARKER(body.length, cap).length);
  if (body.length > room) {
    const omitted = body.length - room;
    truncated.push(`${omitted} characters of captured traffic omitted (cap ${cap})`);
    body = body.slice(0, room) + MARKER(omitted, cap);
  }
  return {
    text: body + tail,
    cap,
    truncated,
    secretsIncluded: includeSecrets,
    secretCount: masker.count(),
  };
}
