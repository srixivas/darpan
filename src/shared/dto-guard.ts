import { DETACH_REASONS, REQUESTS_PHASES, RESPONSE_MODES } from "./dto";
import {
  INITIATOR_TYPES,
  MAX_FRAMES,
  MAX_FUNCTION_NAME_LENGTH,
  MAX_REQUEST_ID_LENGTH,
  MAX_URL_LENGTH,
} from "./initiator";
import { KIND_KEYS } from "./kind/types";
import { MAX_TAB_TITLE_CHARS } from "./tab/tab-title";
import { isScope } from "./filter/scope-guard";

// Runtime checks of what the service worker sends. The worker is trusted; these keep a shape
// drift (or a bug) from reaching components that dereference the fields checked here. They check
// presence and type of what the UI reads, not every optional detail.

type Obj = Record<string, unknown>;

export const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null;
export const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isId = (v: unknown): boolean => isInt(v) && v >= 0;
const isTitle = (v: unknown): boolean => isStr(v) && v.length <= MAX_TAB_TITLE_CHARS;
const isStrs = (v: unknown): boolean => Array.isArray(v) && v.every(isStr);
const opt = (v: unknown, check: (x: unknown) => boolean): boolean => v === undefined || check(v);
const oneOf =
  (...values: string[]) =>
  (v: unknown): boolean =>
    isStr(v) && values.includes(v);

const isChild = (v: unknown): boolean =>
  isObject(v) && isStr(v["sessionId"]) && isStr(v["type"]) && isStr(v["url"]);

export function isSessionState(v: unknown): boolean {
  if (!isObject(v)) return false;
  switch (v["kind"]) {
    case "detached":
      return opt(v["reason"], oneOf(...DETACH_REASONS)) && opt(v["tabId"], isInt);
    case "attaching":
      return isInt(v["tabId"]);
    case "attached":
      return (
        isInt(v["tabId"]) &&
        isStr(v["title"]) &&
        isStr(v["url"]) &&
        Array.isArray(v["children"]) &&
        v["children"].every(isChild)
      );
    case "error":
      return isStr(v["message"]) && opt(v["tabId"], isInt);
    default:
      return false;
  }
}

const isFlags = (v: unknown): boolean =>
  isObject(v) &&
  ["preflight", "fromCache", "redirected", "requestBodyIncomplete"].every((k) => isBool(v[k])) &&
  ["intercepted", "edited", "responseEdited"].every((k) => opt(v[k], isBool));

/** Fields shared by history summaries and full entries. */
const isEntryBase = (v: Obj): boolean =>
  isInt(v["id"]) &&
  isStr(v["requestId"]) &&
  opt(v["sessionId"], isStr) &&
  opt(v["tabId"], isId) &&
  opt(v["tabEpoch"], isId) &&
  opt(v["tabTitle"], isTitle) &&
  oneOf("page", "iframe", "worker", "service_worker", "other")(v["contextType"]) &&
  isStr(v["resourceType"]) &&
  isNum(v["startedAt"]) &&
  oneOf("pending", "complete", "failed")(v["state"]) &&
  isFlags(v["flags"]) &&
  opt(v["durationMs"], isNum) &&
  opt(v["mimeType"], isStr) &&
  opt(v["encodedBytes"], isNum) &&
  opt(v["error"], isStr);

const isAuth = (v: unknown): boolean =>
  isObject(v) &&
  oneOf("authn", "unauthn")(v["state"]) &&
  Array.isArray(v["signals"]) &&
  v["signals"].every(
    (s) =>
      isObject(s) &&
      (s["kind"] === "cookie"
        ? isNum(s["count"])
        : s["kind"] === "authorization" || s["kind"] === "proxy-authorization"
          ? isStr(s["scheme"])
          : (s["kind"] === "header" || s["kind"] === "query") && isStr(s["name"])),
  );

const isKindSummary = (v: unknown): boolean =>
  isObject(v) &&
  oneOf(...KIND_KEYS)(v["req"]) &&
  opt(v["res"], oneOf(...KIND_KEYS)) &&
  opt(
    v["gql"],
    (g) =>
      isObject(g) &&
      oneOf("query", "mutation", "subscription", "unknown")(g["op"]) &&
      opt(g["name"], isStr) &&
      opt(g["batch"], isNum) &&
      opt(g["introspection"], isBool) &&
      opt(g["persisted"], isBool),
  ) &&
  opt(
    v["mismatch"],
    (m) =>
      isObject(m) &&
      oneOf("request", "response")(m["side"]) &&
      (m["declared"] === null || isStr(m["declared"])) &&
      oneOf(...KIND_KEYS)(m["looks"]),
  );

export const isSummary = (v: unknown): boolean =>
  isObject(v) &&
  isEntryBase(v) &&
  isStr(v["method"]) &&
  isStr(v["url"]) &&
  opt(v["status"], isInt) &&
  opt(v["responseBytes"], isNum) &&
  opt(v["hasBody"], isBool) &&
  opt(v["hasCookie"], isBool) &&
  opt(v["auth"], isAuth) &&
  opt(v["kind"], isKindSummary);

const isHeaders = (v: unknown): boolean =>
  Array.isArray(v) && v.every((h) => isObject(h) && isStr(h["name"]) && isStr(h["value"]));

const isBody = (v: unknown): boolean =>
  isObject(v) && isStr(v["base64"]) && opt(v["unavailable"], isStr);

const isMessage = (v: unknown): boolean =>
  isObject(v) && isStr(v["httpVersion"]) && isHeaders(v["headers"]) && opt(v["body"], isBody);

const isRequest = (v: unknown): boolean =>
  isMessage(v) && isObject(v) && isStr(v["method"]) && isStr(v["url"]);

const isResponse = (v: unknown): boolean =>
  isMessage(v) && isObject(v) && isInt(v["status"]) && isStr(v["statusText"]);

const isPlainObject = (v: unknown): v is Obj => isObject(v) && !Array.isArray(v);
const isBoundedStr =
  (max: number) =>
  (v: unknown): boolean =>
    isStr(v) && v.length <= max;
const isNonNegInt = (v: unknown): boolean => isInt(v) && v >= 0;

const isInitiatorFrame = (v: unknown): boolean =>
  isPlainObject(v) &&
  opt(v["functionName"], isBoundedStr(MAX_FUNCTION_NAME_LENGTH)) &&
  isBoundedStr(MAX_URL_LENGTH)(v["url"]) &&
  isNonNegInt(v["lineNumber"]) &&
  isNonNegInt(v["columnNumber"]);

const isInitiatorFrames = (v: unknown): boolean => {
  if (!Array.isArray(v) || v.length > MAX_FRAMES) return false;
  for (let i = 0; i < v.length; i++) {
    if (!Object.hasOwn(v, i) || !isInitiatorFrame(v[i])) return false;
  }
  return true;
};

const isInitiator = (v: unknown): boolean =>
  isPlainObject(v) &&
  oneOf(...INITIATOR_TYPES)(v["type"]) &&
  opt(v["url"], isBoundedStr(MAX_URL_LENGTH)) &&
  opt(v["lineNumber"], isNonNegInt) &&
  opt(v["columnNumber"], isNonNegInt) &&
  opt(v["requestId"], isBoundedStr(MAX_REQUEST_ID_LENGTH)) &&
  opt(v["frames"], isInitiatorFrames) &&
  isBool(v["hasUserGesture"]) &&
  opt(v["inheritedFromRedirect"], isBool);

export const isEntry = (v: unknown): boolean =>
  isObject(v) &&
  isEntryBase(v) &&
  isRequest(v["request"]) &&
  opt(v["response"], isResponse) &&
  opt(v["initiator"], isInitiator);

const isPaused = (v: unknown): boolean =>
  isObject(v) &&
  isStr(v["id"]) &&
  oneOf("request", "response")(v["stage"]) &&
  isStr(v["method"]) &&
  isStr(v["url"]) &&
  isStr(v["resourceType"]) &&
  isNum(v["pausedAt"]) &&
  isInt(v["rev"]) &&
  v["rev"] >= 0 &&
  isBool(v["redirect"]) &&
  isBool(v["streaming"]) &&
  isBool(v["hasDraft"]) &&
  isStrs(v["notes"]) &&
  isStrs(v["setCookies"]) &&
  opt(v["status"], isInt) &&
  opt(v["bodyUnavailable"], isStr) &&
  opt(v["initiator"], isInitiator);

const isResponseMode = oneOf(...RESPONSE_MODES);

const isInterceptState = (v: unknown): boolean =>
  isObject(v) &&
  isBool(v["requests"]) &&
  oneOf(...REQUESTS_PHASES)(v["requestsPhase"]) &&
  isInt(v["seq"]) &&
  isInt(v["uncovered"]) &&
  v["uncovered"] >= 0 &&
  opt(v["requestsError"], isStr) &&
  opt(v["notice"], isStr) &&
  opt(v["resumeBanner"], isBool) &&
  isBool(v["responses"]) &&
  isResponseMode(v["responseMode"]) &&
  isInt(v["overflow"]) &&
  v["overflow"] >= 0 &&
  isScope(v["scope"]);

export const isIntercept = (v: unknown): boolean =>
  isObject(v) &&
  isInterceptState(v["state"]) &&
  Array.isArray(v["queue"]) &&
  v["queue"].every(isPaused) &&
  opt(v["total"], isInt);

export const isInterceptDelta = (v: unknown): boolean =>
  isObject(v) &&
  isInterceptState(v["state"]) &&
  Array.isArray(v["upserts"]) &&
  v["upserts"].every(isPaused) &&
  isStrs(v["removed"]) &&
  isStrs(v["draftOn"]) &&
  isStrs(v["draftOff"]);

export const isRawText = (v: unknown): boolean =>
  isObject(v) &&
  isStr(v["id"]) &&
  isInt(v["rev"]) &&
  v["rev"] >= 0 &&
  isStr(v["raw"]) &&
  opt(v["tooLarge"], isStr);

export const isForwardResult = (v: unknown): boolean =>
  isObject(v) &&
  isStr(v["id"]) &&
  isBool(v["ok"]) &&
  isStrs(v["warnings"]) &&
  opt(v["error"], isStr);

const isTimings = (v: unknown): boolean =>
  isObject(v) && isNum(v["sentAt"]) && v["sentAt"] >= 0 && isNum(v["ms"]) && v["ms"] >= 0;

export const isRepeaterResult = (v: unknown): boolean =>
  isObject(v) &&
  isInt(v["status"]) &&
  v["status"] >= 0 &&
  isStr(v["statusText"]) &&
  isStr(v["httpVersion"]) &&
  isHeaders(v["headers"]) &&
  opt(v["body"], isBody) &&
  isTimings(v["timings"]) &&
  isNum(v["size"]) &&
  v["size"] >= 0 &&
  isStrs(v["warnings"]) &&
  opt(v["error"], isStr);

export const isPluginError = (v: unknown): boolean =>
  isObject(v) && isStr(v["pluginId"]) && isStr(v["message"]) && isNum(v["at"]);
