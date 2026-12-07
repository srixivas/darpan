import type { HistoryEntryDto } from "../../../shared/dto";
import type { LlmSource } from "../../components/llm-source";
import type { RepeaterTab } from "../../state/repeater-store";
import { llmSourceFromRaw } from "../../tabs/intercept/llm-source";
import { resolveHistoryEntry, type ActionCtx } from "../context";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const COPY_LLM_ACTION_ID = "copy.llm";

export function entryToLlmSource(entry: HistoryEntryDto): LlmSource {
  return {
    ok: true,
    exchanges: [
      {
        request: entry.request,
        ...(entry.response ? { response: entry.response } : {}),
        ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
        ...(entry.error === undefined ? {} : { error: entry.error }),
        ...(entry.tabTitle === undefined ? {} : { tabTitle: entry.tabTitle }),
      },
    ],
  };
}

function latestRepeaterResponse(tab: RepeaterTab) {
  const result = tab.history[tab.cursor]?.result;
  if (!result || result.error !== undefined) return undefined;
  const { status, statusText, httpVersion, headers, body } = result;
  return {
    value: { status, statusText, httpVersion, headers, ...(body ? { body } : {}) },
    durationMs: result.timings.ms,
  };
}

async function resolveLlmSource(ctx: ActionCtx): Promise<LlmSource | null> {
  if (
    (ctx.surface === "history-detail" ||
      ctx.surface === "history-row" ||
      ctx.surface === "intercept-item" ||
      ctx.surface === "repeater") &&
    ctx.llmSource !== undefined
  ) {
    return ctx.llmSource();
  }
  if (ctx.surface === "history-detail") {
    return entryToLlmSource(ctx.entry);
  }
  if (ctx.surface === "history-row") {
    const entry = await resolveHistoryEntry(ctx);
    return entry ? entryToLlmSource(entry) : { ok: false, error: "entry is no longer available" };
  }
  if (ctx.surface === "intercept-item") {
    if (ctx.item.stage !== "request") return { ok: false, error: "only requests can be copied" };
    if (ctx.raw === undefined) return { ok: false, error: "still loading" };
    const scheme = ctx.item.url.startsWith("http://") ? "http" : "https";
    return llmSourceFromRaw(ctx.raw, scheme);
  }
  if (ctx.surface === "repeater") {
    if (!ctx.tab) return { ok: false, error: "no active tab" };
    return llmSourceFromRaw(ctx.tab.raw, ctx.scheme, latestRepeaterResponse(ctx.tab));
  }
  return null;
}

export const copyLlmAction: ActionDef = {
  id: COPY_LLM_ACTION_ID,
  label: "Copy for LLM",
  icon: "✦",
  group: "Copy",
  priority: 20,
  surfaces: ["history-detail", "history-row", "intercept-item", "repeater"],
  variant: "ai",
  testId: "copy-llm-button",
  enabled: (ctx) => {
    if (ctx.surface === "history-detail" || ctx.surface === "history-row") {
      return ENABLED;
    }
    if (ctx.surface === "intercept-item") {
      if (ctx.item.stage !== "request") {
        return disabledBecause("Only requests can be copied for LLM");
      }
      if (ctx.raw === undefined) {
        return disabledBecause("Request is still loading");
      }
      return ENABLED;
    }
    if (ctx.surface === "repeater") {
      return ctx.tab ? ENABLED : disabledBecause("No active Repeater tab");
    }
    return disabledBecause("Unavailable on this surface");
  },
  run: async (ctx) => {
    if (
      ctx.surface !== "history-detail" &&
      ctx.surface !== "history-row" &&
      ctx.surface !== "intercept-item" &&
      ctx.surface !== "repeater"
    ) {
      return;
    }
    const src = await resolveLlmSource(ctx);
    if (!src) return;
    if (src.ok) {
      ctx.onOpenLlmDialog?.(src);
    } else {
      ctx.onCopyLlmError?.(`Cannot copy: ${src.error}`);
    }
  },
};
