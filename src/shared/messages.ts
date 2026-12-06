import {
  ICON_ACTIONS,
  RESPONSE_MODES,
  SURFACES,
  type ForwardResultDto,
  type HistoryEntryDto,
  type HistorySummaryDto,
  type InterceptDeltaDto,
  type InterceptSnapshotDto,
  type RawTextDto,
  type RepeaterResultDto,
  type ResponseMode,
  type SessionStateDto,
  type IconAction,
  type PluginErrorDto,
  type Surface,
  type UiSettingsDto,
} from "./dto";
import {
  isEntry,
  isForwardResult,
  isInt,
  isIntercept,
  isInterceptDelta,
  isPluginError,
  isRawText,
  isObject,
  isRepeaterResult,
  isSessionState,
  isSummary,
} from "./dto-guard";
import type { Scope } from "./filter/scope";
import { isScope } from "./filter/scope-guard";

/** Name of the long-lived port the UI page opens to the service worker. */
export const PORT_NAME = "darpan-ui";

/** Longest paused-item id the UI may send. */
export const MAX_ID_CHARS = 200;
/** Longest repeater send/tab id the UI may send. */
export const MAX_REPEATER_ID_CHARS = 100;
/** Most ids in one bulk forward/drop. */
export const MAX_IDS = 500;
/** Largest edited raw message the UI may send (10 MB of text). */
export const MAX_RAW_CHARS = 10 * 1024 * 1024;

export type UiToBg =
  | { type: "ping" }
  /** First message on every connection: which surface this page is. */
  | { type: "hello"; surface: Surface }
  | { type: "ui.setIconAction"; mode: IconAction }
  | { type: "ui.ackResponsibleUse"; version: number }
  | { type: "attach"; tabId: number }
  | { type: "detach" }
  /** The user closed the "interception paused" notice. */
  | { type: "notice.dismiss" }
  | { type: "plugins.dismissErrors" }
  | { type: "getSnapshot" }
  | { type: "getEntry"; id: number }
  /** "Load body" / "Load anyway": fetch a body that is not loaded on its own; answered with an `entry`. */
  | { type: "history.loadBody"; id: number }
  | { type: "clearHistory" }
  | { type: "intercept.set"; requests: boolean }
  | { type: "intercept.dismissResumeBanner" }
  | { type: "intercept.responses"; enabled: boolean; mode?: ResponseMode }
  | { type: "intercept.scope"; scope: Scope }
  | { type: "intercept.forward"; id: string; raw?: string; interceptResponse?: boolean }
  | { type: "intercept.drop"; id: string }
  /** Reads a compressed response left unread; it is forwarded unchanged unless its body is edited. */
  | { type: "intercept.loadBody"; id: string }
  | { type: "intercept.forwardMany"; ids: string[] }
  | { type: "intercept.dropMany"; ids: string[] }
  | { type: "intercept.forwardAll" }
  /** This surface now holds (or no longer holds) an unsent edit of a paused item. */
  | { type: "intercept.draft"; id: string; edited: boolean }
  /** The raw message of one paused item; the queue itself carries none. */
  | { type: "intercept.getRaw"; id: string }
  /** The UI missed a queue version: send the whole light queue again. */
  | { type: "intercept.resync" }
  | {
      type: "repeater.send";
      id: string;
      raw: string;
      followRedirects: boolean;
      scheme?: "http" | "https";
    };

export type BgToUi =
  | { type: "pong"; version: string }
  | { type: "state"; state: SessionStateDto }
  | {
      type: "snapshot";
      state: SessionStateDto;
      entries: HistorySummaryDto[];
      intercept: InterceptSnapshotDto & { v: number };
      ui?: UiSettingsDto;
      pluginErrors?: PluginErrorDto[];
    }
  | { type: "ui.state"; ui: UiSettingsDto }
  | { type: "plugins.errors"; errors: PluginErrorDto[] }
  | { type: "history"; upserts: HistorySummaryDto[] }
  | { type: "history.cleared" }
  | { type: "entry"; entry: HistoryEntryDto | null; id: number }
  /** `ids` names the paused items a failed forward/drop was about; without it the error is general. */
  | { type: "error"; message: string; ids?: string[] }
  /**
   * The whole light queue, at version `v`: after a resync request or when a delta cannot express
   * the change. Changes after it arrive as `intercept.delta` with `v + 1`, `v + 2`, ...
   */
  | ({ type: "intercept.state"; v: number } & InterceptSnapshotDto)
  | ({ type: "intercept.delta"; v: number } & InterceptDeltaDto)
  /** Reply to `intercept.getRaw`; `text` is null when the item is no longer paused. */
  | { type: "intercept.raw"; id: string; text: RawTextDto | null }
  | { type: "intercept.result"; result: ForwardResultDto }
  | { type: "repeater.result"; id: string; result: RepeaterResultDto };

const isPositiveInt = (v: unknown): v is number => isInt(v) && v > 0;
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS;
const isRepeaterId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_REPEATER_ID_CHARS;
const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= MAX_IDS && v.every(isId);
const isOptional = (v: unknown, check: (x: unknown) => boolean): boolean =>
  v === undefined || check(v);
const isRaw = (v: unknown): boolean => typeof v === "string" && v.length <= MAX_RAW_CHARS;

const isIconAction = (v: unknown): v is IconAction => ICON_ACTIONS.some((a) => a === v);
const isResponseMode = (v: unknown): v is ResponseMode => RESPONSE_MODES.some((m) => m === v);
const isScheme = (v: unknown): v is "http" | "https" => v === "http" || v === "https";
const isSurface = (v: unknown): v is Surface => SURFACES.some((x) => x === v);

export function isUiToBg(value: unknown): value is UiToBg {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "ping":
    case "detach":
    case "notice.dismiss":
    case "plugins.dismissErrors":
    case "getSnapshot":
    case "clearHistory":
    case "intercept.forwardAll":
      return true;
    case "hello":
      return isSurface(value["surface"]);
    case "ui.setIconAction":
      return isIconAction(value["mode"]);
    case "ui.ackResponsibleUse":
      return isPositiveInt(value["version"]);
    case "attach":
      return isPositiveInt(value["tabId"]);
    case "getEntry":
    case "history.loadBody":
      return isInt(value["id"]);
    case "intercept.set":
      return isBool(value["requests"]);
    case "intercept.responses":
      return isBool(value["enabled"]) && isOptional(value["mode"], isResponseMode);
    case "intercept.scope":
      return isScope(value["scope"]);
    case "intercept.forward":
      return (
        isId(value["id"]) &&
        isOptional(value["raw"], isRaw) &&
        isOptional(value["interceptResponse"], isBool)
      );
    case "intercept.drop":
    case "intercept.loadBody":
      return isId(value["id"]);
    case "intercept.forwardMany":
    case "intercept.dropMany":
      return isIds(value["ids"]);
    case "intercept.draft":
      return isId(value["id"]) && isBool(value["edited"]);
    case "intercept.getRaw":
      return isId(value["id"]);
    case "intercept.resync":
    case "intercept.dismissResumeBanner":
      return true;
    case "repeater.send":
      return (
        isRepeaterId(value["id"]) &&
        isRaw(value["raw"]) &&
        isBool(value["followRedirects"]) &&
        isOptional(value["scheme"], isScheme)
      );
    default:
      return false;
  }
}

const isUiSettings = (v: unknown): boolean =>
  isObject(v) && isIconAction(v["iconAction"]) && isBool(v["responsibleUseAcked"]);

const isPluginErrors = (v: unknown): boolean => Array.isArray(v) && v.every(isPluginError);

const isVersionedIntercept = (v: unknown): boolean =>
  isObject(v) && isInt(v["v"]) && isIntercept(v);

export function isBgToUi(value: unknown): value is BgToUi {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "pong":
      return typeof value["version"] === "string";
    case "state":
      return isSessionState(value["state"]);
    case "snapshot":
      return (
        isSessionState(value["state"]) &&
        Array.isArray(value["entries"]) &&
        value["entries"].every(isSummary) &&
        // Checked only when present: the history part of a snapshot stays usable on its own.
        isOptional(value["intercept"], isVersionedIntercept) &&
        isOptional(value["ui"], isUiSettings) &&
        isOptional(value["pluginErrors"], isPluginErrors)
      );
    case "ui.state":
      return isUiSettings(value["ui"]);
    case "plugins.errors":
      return isPluginErrors(value["errors"]);
    case "history":
      return Array.isArray(value["upserts"]) && value["upserts"].every(isSummary);
    case "history.cleared":
      return true;
    case "entry":
      return isInt(value["id"]) && (value["entry"] === null || isEntry(value["entry"]));
    case "error":
      return (
        typeof value["message"] === "string" &&
        (value["ids"] === undefined ||
          (Array.isArray(value["ids"]) && value["ids"].every((i) => typeof i === "string")))
      );
    case "intercept.state":
      return isInt(value["v"]) && isIntercept(value);
    case "intercept.delta":
      return isInt(value["v"]) && isInterceptDelta(value);
    case "intercept.raw":
      return isId(value["id"]) && (value["text"] === null || isRawText(value["text"]));
    case "intercept.result":
      return isForwardResult(value["result"]);
    case "repeater.result":
      return isRepeaterId(value["id"]) && isRepeaterResult(value["result"]);
    default:
      return false;
  }
}
