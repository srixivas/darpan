import {
  ICON_ACTIONS,
  SURFACES,
  type ForwardResultDto,
  type HistoryEntryDto,
  type HistorySummaryDto,
  type InterceptSnapshotDto,
  type SessionStateDto,
  type IconAction,
  type Surface,
  type UiSettingsDto,
} from "./dto";
import type { Scope } from "./filter/scope";
import { isScope } from "./filter/scope-guard";

/** Name of the long-lived port the UI page opens to the service worker. */
export const PORT_NAME = "darpan-ui";

/** Longest paused-item id the UI may send. */
export const MAX_ID_CHARS = 200;
/** Most ids in one bulk forward/drop. */
export const MAX_IDS = 500;
/** Largest edited raw message the UI may send (10 MB of text). */
export const MAX_RAW_CHARS = 10 * 1024 * 1024;

export type UiToBg =
  | { type: "ping" }
  /** First message on every connection: which surface this page is. */
  | { type: "hello"; surface: Surface }
  | { type: "ui.setIconAction"; mode: IconAction }
  | { type: "attach"; tabId: number }
  | { type: "detach" }
  | { type: "getSnapshot" }
  | { type: "getEntry"; id: number }
  | { type: "clearHistory" }
  | { type: "intercept.set"; requests: boolean }
  | { type: "intercept.responses"; enabled: boolean }
  | { type: "intercept.scope"; scope: Scope }
  | { type: "intercept.forward"; id: string; raw?: string; interceptResponse?: boolean }
  | { type: "intercept.drop"; id: string }
  | { type: "intercept.forwardMany"; ids: string[] }
  | { type: "intercept.dropMany"; ids: string[] }
  | { type: "intercept.forwardAll" };

export type BgToUi =
  | { type: "pong"; version: string }
  | { type: "state"; state: SessionStateDto }
  | {
      type: "snapshot";
      state: SessionStateDto;
      entries: HistorySummaryDto[];
      intercept: InterceptSnapshotDto;
      ui?: UiSettingsDto;
    }
  | { type: "ui.state"; ui: UiSettingsDto }
  | { type: "history"; upserts: HistorySummaryDto[] }
  | { type: "entry"; entry: HistoryEntryDto | null; id: number }
  | { type: "error"; message: string }
  /** The full intercept state and queue, on every change (the queue is small). */
  | ({ type: "intercept.state" } & InterceptSnapshotDto)
  | { type: "intercept.result"; result: ForwardResultDto };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isPositiveInt = (v: unknown): v is number => isInt(v) && v > 0;
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS;
const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_IDS && v.every(isId);
const isOptional = (v: unknown, check: (x: unknown) => boolean): boolean =>
  v === undefined || check(v);
const isRaw = (v: unknown): boolean => typeof v === "string" && v.length <= MAX_RAW_CHARS;

const isIconAction = (v: unknown): v is IconAction => ICON_ACTIONS.some((a) => a === v);
const isSurface = (v: unknown): v is Surface => SURFACES.some((x) => x === v);

export function isUiToBg(value: unknown): value is UiToBg {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "ping":
    case "detach":
    case "getSnapshot":
    case "clearHistory":
    case "intercept.forwardAll":
      return true;
    case "hello":
      return isSurface(value["surface"]);
    case "ui.setIconAction":
      return isIconAction(value["mode"]);
    case "attach":
      return isPositiveInt(value["tabId"]);
    case "getEntry":
      return isInt(value["id"]);
    case "intercept.set":
      return isBool(value["requests"]);
    case "intercept.responses":
      return isBool(value["enabled"]);
    case "intercept.scope":
      return isScope(value["scope"]);
    case "intercept.forward":
      return (
        isId(value["id"]) &&
        isOptional(value["raw"], isRaw) &&
        isOptional(value["interceptResponse"], isBool)
      );
    case "intercept.drop":
      return isId(value["id"]);
    case "intercept.forwardMany":
    case "intercept.dropMany":
      return isIds(value["ids"]);
    default:
      return false;
  }
}

// Shallow on purpose: the service worker is trusted, so this only guards against shape drift.
const isState = (v: unknown): boolean => isObject(v) && typeof v["kind"] === "string";
const isSummary = (v: unknown): boolean => isObject(v) && isInt(v["id"]);
const isPaused = (v: unknown): boolean => isObject(v) && typeof v["id"] === "string";
const isIntercept = (v: unknown): boolean =>
  isObject(v) && isObject(v["state"]) && Array.isArray(v["queue"]) && v["queue"].every(isPaused);

const isUiSettings = (v: unknown): boolean => isObject(v) && isIconAction(v["iconAction"]);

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
        value["entries"].every(isSummary) &&
        // Checked only when present: the history part of a snapshot stays usable on its own.
        isOptional(value["intercept"], isIntercept) &&
        isOptional(value["ui"], isUiSettings)
      );
    case "ui.state":
      return isUiSettings(value["ui"]);
    case "history":
      return Array.isArray(value["upserts"]) && value["upserts"].every(isSummary);
    case "entry":
      return isInt(value["id"]) && (value["entry"] === null || isSummary(value["entry"]));
    case "error":
      return typeof value["message"] === "string";
    case "intercept.state":
      return isIntercept(value);
    case "intercept.result":
      return isObject(value["result"]) && typeof value["result"]["id"] === "string";
    default:
      return false;
  }
}
