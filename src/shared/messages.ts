import type { HistoryEntryDto, HistorySummaryDto, SessionStateDto } from "./dto";

/** Name of the long-lived port the UI page opens to the service worker. */
export const PORT_NAME = "darpan-ui";

export type UiToBg =
  | { type: "ping" }
  | { type: "attach"; tabId: number }
  | { type: "detach" }
  | { type: "getSnapshot" }
  | { type: "getEntry"; id: number }
  | { type: "clearHistory" };

export type BgToUi =
  | { type: "pong"; version: string }
  | { type: "state"; state: SessionStateDto }
  | { type: "snapshot"; state: SessionStateDto; entries: HistorySummaryDto[] }
  | { type: "history"; upserts: HistorySummaryDto[] }
  | { type: "entry"; entry: HistoryEntryDto | null; id: number }
  | { type: "error"; message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isPositiveInt = (v: unknown): v is number => isInt(v) && v > 0;

export function isUiToBg(value: unknown): value is UiToBg {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "ping":
    case "detach":
    case "getSnapshot":
    case "clearHistory":
      return true;
    case "attach":
      return isPositiveInt(value["tabId"]);
    case "getEntry":
      return isInt(value["id"]);
    default:
      return false;
  }
}

// Shallow on purpose: the service worker is trusted, so this only guards against shape drift.
const isState = (v: unknown): boolean => isObject(v) && typeof v["kind"] === "string";
const isSummary = (v: unknown): boolean => isObject(v) && isInt(v["id"]);

export function isBgToUi(value: unknown): value is BgToUi {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "pong":
      return typeof value["version"] === "string";
    case "state":
      return isState(value["state"]);
    case "snapshot":
      return (
        isState(value["state"]) &&
        Array.isArray(value["entries"]) &&
        value["entries"].every(isSummary)
      );
    case "history":
      return Array.isArray(value["upserts"]) && value["upserts"].every(isSummary);
    case "entry":
      return isInt(value["id"]) && (value["entry"] === null || isSummary(value["entry"]));
    case "error":
      return typeof value["message"] === "string";
    default:
      return false;
  }
}
