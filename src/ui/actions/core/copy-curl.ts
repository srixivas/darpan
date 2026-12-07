import { toCurl } from "../../../shared/curl";
import { copyText } from "../../components/clipboard";
import { credentialRules } from "../../state/credential-rules";
import { curlRequestFromRaw } from "../../tabs/intercept/curl-source";
import { resolveHistoryEntry, type ActionCtx, type RequestCurlSource } from "../context";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const COPY_CURL_ACTION_ID = "copy.curl";

async function resolveCurlSource(ctx: ActionCtx): Promise<RequestCurlSource | null> {
  if (
    (ctx.surface === "history-detail" ||
      ctx.surface === "history-row" ||
      ctx.surface === "intercept-item" ||
      ctx.surface === "repeater") &&
    ctx.curlSource !== undefined
  ) {
    return ctx.curlSource();
  }
  if (ctx.surface === "history-detail") {
    return { ok: true, request: ctx.entry.request };
  }
  if (ctx.surface === "history-row") {
    const entry = await resolveHistoryEntry(ctx);
    return entry
      ? { ok: true, request: entry.request }
      : { ok: false, error: "entry is no longer available" };
  }
  if (ctx.surface === "intercept-item") {
    if (ctx.item.stage !== "request") return { ok: false, error: "only requests can be copied" };
    if (ctx.raw === undefined) return { ok: false, error: "still loading" };
    const scheme = ctx.item.url.startsWith("http://") ? "http" : "https";
    return curlRequestFromRaw(ctx.raw, scheme);
  }
  if (ctx.surface === "repeater") {
    if (!ctx.tab) return { ok: false, error: "no active tab" };
    return curlRequestFromRaw(ctx.tab.raw, ctx.scheme);
  }
  return null;
}

export const copyCurlAction: ActionDef = {
  id: COPY_CURL_ACTION_ID,
  label: "Copy as curl",
  icon: "⎘",
  group: "Copy",
  priority: 10,
  surfaces: ["history-detail", "history-row", "intercept-item", "repeater"],
  testId: "copy-curl-button",
  enabled: (ctx) => {
    if (ctx.surface === "history-detail" || ctx.surface === "history-row") {
      return ENABLED;
    }
    if (ctx.surface === "intercept-item") {
      if (ctx.item.stage !== "request") {
        return disabledBecause("Only requests can be copied as cURL");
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
    const src = await resolveCurlSource(ctx);
    if (!src) return;
    if (!src.ok) {
      ctx.onCopyCurlResult?.({ kind: "error", message: `Cannot copy: ${src.error}` });
      return;
    }
    const includeSecrets = Boolean(ctx.includeSecrets);
    const text = toCurl(src.request, { includeSecrets, rules: credentialRules.value });
    const label = includeSecrets ? "Copied with secrets" : "Copied";
    if (await copyText(text)) {
      ctx.onCopyCurlResult?.({
        kind: "copied",
        status: src.note ? `${label}; ${src.note}` : label,
      });
    } else {
      ctx.onCopyCurlResult?.({
        kind: "fallback",
        text,
        status: src.note ?? "",
      });
    }
  },
};
