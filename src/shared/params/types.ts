import type { Header } from "../http/types";

export type KnownParamLocation = "query" | "form" | "json" | "multipart";

/** Extensible parameter location so future adapters (e.g. GraphQL) can register sub-tabs. */
export type ParamLocation = KnownParamLocation | (string & Record<never, never>);

export type KnownParamValueType = "string" | "number" | "boolean" | "null" | "file";

/** Extensible parameter value type for specialized adapters. */
export type ParamValueType = KnownParamValueType | (string & Record<never, never>);

export type KnownParamBadge = "double-encoded" | "jwt" | "base64";

/** Extensible badge type so specialized adapters can attach domain-specific markers. */
export type ParamBadge = KnownParamBadge | (string & Record<never, never>);

export type ParamEncoding = "form" | "percent";

export type ParamFileMeta = {
  filename?: string;
  contentType?: string;
  bytes: number;
};

export type ParamSpan = {
  start: number;
  end: number;
};

export type ParamRow = {
  id: string;
  location: ParamLocation;
  name: string;
  value: string;
  rawValue?: string;
  type: ParamValueType;
  badges: ParamBadge[];
  readOnly?: boolean;
  fileMeta?: ParamFileMeta;
  span?: ParamSpan;
};

export type ParamTabHint = {
  id: string;
  label: string;
  location: ParamLocation;
  count?: number;
};

export type ParamParseResult = {
  rows: ParamRow[];
  truncated: boolean;
  totalCount?: number;
  errors: string[];
  extraTabs?: ParamTabHint[];
};

export type ParamEditOp =
  | {
      type: "edit";
      id: string;
      name?: string;
      value?: string;
      valueType?: ParamValueType;
      encoding?: ParamEncoding;
    }
  | {
      type: "add";
      location: ParamLocation;
      name: string;
      value: string;
      valueType?: ParamValueType;
      encoding?: ParamEncoding;
    }
  | {
      type: "remove";
      id: string;
    }
  | {
      type: "reorder";
      location: ParamLocation;
      ids: string[];
    };

export type ParamApplyResult = {
  ok: boolean;
  raw: string;
  errors: string[];
};

export type ParamMessageKind = "request" | "response";

export type ParamApplyOptions = {
  kind?: ParamMessageKind;
};

export type ParamParseInput = {
  raw?: string;
  kind: ParamMessageKind;
  target?: string;
  targetOffset?: number;
  headers: Header[];
  body: string;
  bodyOffset?: number;
  maxParams?: number;
  maxDepth?: number;
};

export type ParamAdapter = {
  id: string;
  location: ParamLocation;
  /** Additional sub-tab locations (e.g. from `extraTabs`) that route edits to this adapter. */
  locations?: readonly ParamLocation[];
  label: string;
  supportsResponse?: boolean;
  parse(input: ParamParseInput): ParamParseResult;
  applyEdits?(raw: string, ops: ParamEditOp[], opts?: ParamApplyOptions): ParamApplyResult;
};

export type ParamHttpSource =
  | string
  | {
      raw: string;
      kind?: ParamMessageKind;
      maxParams?: number;
      maxDepth?: number;
    }
  | ParamParseInput;
