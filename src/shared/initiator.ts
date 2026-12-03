export const INITIATOR_TYPES = [
  "parser",
  "script",
  "preload",
  "SignedExchange",
  "preflight",
  "other",
] as const;

export type InitiatorType = (typeof INITIATOR_TYPES)[number];

/** 0-indexed CDP line and column numbers for a call frame. */
export type InitiatorFrame = {
  functionName?: string;
  url: string;
  lineNumber: number;
  columnNumber: number;
};

export type RequestInitiator = {
  type: InitiatorType;
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
  requestId?: string;
  frames?: InitiatorFrame[];
  hasUserGesture: boolean;
  inheritedFromRedirect?: boolean;
};

export type InitiatorSummary = {
  primaryLabel: string;
  sourceLocation?: string;
  gestureLabel?: string;
  frames: InitiatorFrame[];
  isUnavailable: boolean;
};

export const MAX_URL_LENGTH = 2048;
export const MAX_FUNCTION_NAME_LENGTH = 128;
export const MAX_REQUEST_ID_LENGTH = 256;
export const MAX_FRAMES = 16;
const MAX_STACK_DEPTH = 32;
const MAX_FRAME_SCAN = MAX_FRAMES * 4;

const INITIATOR_TYPE_SET: ReadonlySet<string> = new Set(INITIATOR_TYPES);

const TYPE_LABELS: Record<InitiatorType, string> = {
  parser: "Parser",
  script: "Script",
  preload: "Preload",
  SignedExchange: "SignedExchange",
  preflight: "CORS preflight",
  other: "Other",
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function isFilteredControl(code: number): boolean {
  if (code < 0x20 || code === 0x7f) return true;
  if (code >= 0x80 && code <= 0x9f) return true;
  if (code === 0x061c || code === 0x200e || code === 0x200f) return true;
  if (code === 0x2028 || code === 0x2029) return true;
  if (code >= 0x202a && code <= 0x202e) return true;
  if (code >= 0x2066 && code <= 0x2069) return true;
  return false;
}

function sanitizeText(value: string, maxLen: number): string {
  if (maxLen <= 0) return "";
  const limit = Math.min(value.length, maxLen * 4);
  let out = "";
  for (let i = 0; i < limit && out.length < maxLen; i++) {
    const code = value.charCodeAt(i);
    if (!isFilteredControl(code)) out += value[i];
  }
  if (out.length > 0) {
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) {
      out = out.slice(0, -1);
    }
  }
  return out;
}

function nonNegInt(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return undefined;
  const n = Math.floor(v);
  return n === 0 ? 0 : n;
}

function normalizeFrame(raw: unknown): InitiatorFrame | undefined {
  if (!isObj(raw) || typeof raw["url"] !== "string") return undefined;
  const frame: InitiatorFrame = {
    url: sanitizeText(raw["url"], MAX_URL_LENGTH),
    lineNumber: nonNegInt(raw["lineNumber"]) ?? 0,
    columnNumber: nonNegInt(raw["columnNumber"]) ?? 0,
  };
  if (typeof raw["functionName"] === "string") {
    const fn = sanitizeText(raw["functionName"], MAX_FUNCTION_NAME_LENGTH).trim();
    if (fn.length > 0) frame.functionName = fn;
  }
  return frame;
}

function extractFrames(obj: Record<string, unknown>): InitiatorFrame[] {
  const frames: InitiatorFrame[] = [];
  let scanned = 0;
  if (isObj(obj["stack"])) {
    const seen = new Set<unknown>();
    let cur: unknown = obj["stack"];
    let depth = 0;
    while (
      isObj(cur) &&
      !seen.has(cur) &&
      frames.length < MAX_FRAMES &&
      depth < MAX_STACK_DEPTH &&
      scanned < MAX_FRAME_SCAN
    ) {
      seen.add(cur);
      depth++;
      const callFrames = cur["callFrames"];
      if (Array.isArray(callFrames)) {
        for (const raw of callFrames) {
          if (frames.length >= MAX_FRAMES || scanned >= MAX_FRAME_SCAN) break;
          scanned++;
          const frame = normalizeFrame(raw);
          if (frame) frames.push(frame);
        }
      }
      cur = cur["parent"];
    }
    return frames;
  }
  if (Array.isArray(obj["frames"])) {
    for (const raw of obj["frames"]) {
      if (frames.length >= MAX_FRAMES || scanned >= MAX_FRAME_SCAN) break;
      scanned++;
      const frame = normalizeFrame(raw);
      if (frame) frames.push(frame);
    }
  }
  return frames;
}

/**
 * Normalizes a raw CDP `Network.Initiator` (or already-normalized object) into a bounded,
 * control-char-free `RequestInitiator`.
 */
export function normalizeInitiator(
  input: unknown,
  hasUserGesture?: boolean,
): RequestInitiator | undefined {
  if (!isObj(input)) return undefined;
  const rawType = input["type"];
  const type: InitiatorType =
    typeof rawType === "string" && INITIATOR_TYPE_SET.has(rawType)
      ? (rawType as InitiatorType)
      : "other";
  const gesture =
    hasUserGesture !== undefined ? Boolean(hasUserGesture) : input["hasUserGesture"] === true;
  const out: RequestInitiator = { type, hasUserGesture: gesture };

  if (typeof input["url"] === "string") {
    const url = sanitizeText(input["url"], MAX_URL_LENGTH);
    if (url.length > 0) out.url = url;
  }
  const lineNumber = nonNegInt(input["lineNumber"]);
  if (lineNumber !== undefined) out.lineNumber = lineNumber;
  const columnNumber = nonNegInt(input["columnNumber"]);
  if (columnNumber !== undefined) out.columnNumber = columnNumber;
  if (typeof input["requestId"] === "string") {
    const requestId = sanitizeText(input["requestId"], MAX_REQUEST_ID_LENGTH);
    if (requestId.length > 0) out.requestId = requestId;
  }
  const frames = extractFrames(input);
  if (frames.length > 0) out.frames = frames;
  if (input["inheritedFromRedirect"] === true) out.inheritedFromRedirect = true;
  return out;
}

function formatUrlLocation(url: string, lineNumber?: number, columnNumber?: number): string {
  return lineNumber !== undefined ? `${url}:${lineNumber + 1}:${(columnNumber ?? 0) + 1}` : url;
}

/**
 * Formats a normalized initiator into a display summary using only directly observed facts.
 * Converts 0-indexed CDP line/column values to 1-indexed `url:line:col` strings.
 */
export function formatInitiatorSummary(initiator?: RequestInitiator): InitiatorSummary {
  const frames = initiator?.frames ? [...initiator.frames] : [];
  const gestureLabel = initiator?.hasUserGesture ? "Browser reported a user gesture" : undefined;

  if (!initiator || (initiator.type === "other" && !initiator.url && frames.length === 0)) {
    return {
      primaryLabel: "Source unavailable",
      frames,
      isUnavailable: true,
      ...(gestureLabel !== undefined && { gestureLabel }),
    };
  }

  if (initiator.type === "script" && frames[0]) {
    const f = frames[0];
    const primaryLabel = f.functionName ? `Script: ${f.functionName}` : "Script";
    const locFrame = f.url ? f : frames.find((frame) => frame.url.length > 0);
    const sourceLocation = locFrame
      ? `${locFrame.url}:${locFrame.lineNumber + 1}:${locFrame.columnNumber + 1}`
      : initiator.url
        ? formatUrlLocation(initiator.url, initiator.lineNumber, initiator.columnNumber)
        : undefined;
    return {
      primaryLabel,
      ...(sourceLocation !== undefined && { sourceLocation }),
      ...(gestureLabel !== undefined && { gestureLabel }),
      frames,
      isUnavailable: false,
    };
  }

  const primaryLabel = TYPE_LABELS[initiator.type];
  if (initiator.url) {
    const sourceLocation = formatUrlLocation(
      initiator.url,
      initiator.lineNumber,
      initiator.columnNumber,
    );
    return {
      primaryLabel,
      sourceLocation,
      ...(gestureLabel !== undefined && { gestureLabel }),
      frames,
      isUnavailable: false,
    };
  }

  return {
    primaryLabel,
    ...(gestureLabel !== undefined && { gestureLabel }),
    frames,
    isUnavailable: false,
  };
}
