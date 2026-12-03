import { isRecord } from "./body";

const MAX_BATCH_PROBE = 50;

function isRpcMessage(v: unknown, mode: "request" | "response"): boolean {
  if (!isRecord(v) || v["jsonrpc"] !== "2.0") return false;
  if (mode === "request") return typeof v["method"] === "string";
  return "result" in v || "error" in v;
}

export function isJsonRpc(parsed: unknown, mode: "request" | "response"): boolean {
  if (Array.isArray(parsed)) {
    const probe = parsed.slice(0, MAX_BATCH_PROBE);
    return probe.length > 0 && probe.every((m) => isRpcMessage(m, mode));
  }
  return isRpcMessage(parsed, mode);
}
