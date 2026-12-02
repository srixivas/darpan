import type { HistoryEntryDto } from "../../shared/dto";
import {
  base64ToBytes,
  removeHeader,
  serializeRequest,
  utf8Decode,
  type HttpRequest,
} from "../../shared/http";
import { repeaterNameForRequest, sendToRepeater, type RepeaterTab } from "./repeater-store";

type PreparedEntry = {
  request: HttpRequest;
  warning?: string;
};

function stripBody(req: HttpRequest): HttpRequest {
  const { body: _omitted, ...rest } = req;
  void _omitted;
  return { ...rest, headers: removeHeader(req.headers, "Content-Length") };
}

function prepareRequestForRepeater(req: HttpRequest, bodyIncomplete: boolean): PreparedEntry {
  const body = req.body;
  if (!body) {
    return bodyIncomplete
      ? { request: req, warning: "Request body was incomplete when captured." }
      : { request: req };
  }
  if (body.unavailable !== undefined) {
    return {
      request: stripBody(req),
      warning: `Original request body was unavailable (${body.unavailable}) and was omitted.`,
    };
  }
  const bytes = base64ToBytes(body.base64);
  if (utf8Decode(bytes) === null) {
    return {
      request: stripBody(req),
      warning: `Binary request body (${bytes.length} bytes) cannot be edited as text and was omitted.`,
    };
  }
  if (body.truncated || bodyIncomplete) {
    return {
      request: { ...req, body: { base64: body.base64 } },
      warning: "Request body was truncated during capture; only the captured portion is shown.",
    };
  }
  return { request: req };
}

export function sendEntryToRepeater(entry: HistoryEntryDto, handoffNonce?: string): RepeaterTab {
  const req = entry.request;
  const scheme = req.url.startsWith("http://") ? "http" : "https";
  const { request, warning } = prepareRequestForRepeater(req, entry.flags.requestBodyIncomplete);
  return sendToRepeater(serializeRequest(request), repeaterNameForRequest(req.method, req.url), {
    scheme,
    ...(handoffNonce !== undefined && { handoffNonce }),
    ...(warning !== undefined && { warning }),
  });
}
