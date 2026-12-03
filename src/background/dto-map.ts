import type {
  HistoryEntryDto,
  HistorySummaryDto,
  InterceptSnapshotDto,
  PausedItemDto,
  SessionStateDto,
} from "../shared/dto";
import { base64ToBytes, serializeRequest, serializeResponse, type Body } from "../shared/http";
import type { HistoryEntry, HistorySummary } from "./capture/types";
import type { InterceptState, PausedItem } from "./intercept/types";
import type { SessionState } from "./session/state";

/** Longest raw text sent to the editor; the queue goes over the port in full on every change. */
export const MAX_UI_RAW_CHARS = 2 * 1024 * 1024;

// Every mapper returns fresh plain data: the collector mutates live entries, and a port message
// must be structured-clone safe and frozen at the moment it is built.

export function toStateDto(state: SessionState): SessionStateDto {
  if (state.kind !== "attached") return { ...state };
  return { ...state, children: state.children.map((c) => ({ ...c })) };
}

export function toSummaryDto(s: HistorySummary): HistorySummaryDto {
  return { ...s, flags: { ...s.flags } };
}

export function toEntryDto(e: HistoryEntry): HistoryEntryDto {
  return structuredClone(e);
}

/**
 * The editor text of a paused item. A body too large for the editor becomes an
 * `[body unavailable: …]` placeholder, which the edit builders treat as "body unchanged", so an
 * edit of the headers still forwards the original bytes.
 */
function editorText(item: PausedItem): { raw: string; tooLarge?: string } {
  const show = (msg: PausedItem): string =>
    msg.response ? serializeResponse(msg.response) : serializeRequest(msg.request);
  const raw = show(item);
  const body = item.response ? item.response.body : item.request.body;
  if (raw.length <= MAX_UI_RAW_CHARS || !body) return { raw };
  const bytes = base64ToBytes(body.base64).length;
  const tooLarge = `too large to show here (${bytes} bytes); forwarded unchanged`;
  const placeholder: Body = { base64: "", unavailable: tooLarge };
  const shown: PausedItem = item.response
    ? { ...item, response: { ...item.response, body: placeholder } }
    : { ...item, request: { ...item.request, body: placeholder } };
  return { raw: show(shown), tooLarge };
}

export function toPausedItemDto(item: PausedItem, hasDraft = false): PausedItemDto {
  const { raw, tooLarge } = editorText(item);
  const dto: PausedItemDto = {
    id: item.id,
    stage: item.stage,
    method: item.request.method,
    url: item.request.url,
    resourceType: item.resourceType,
    pausedAt: item.pausedAt,
    raw,
    redirect: item.redirect === true,
    notes: [...(item.notes ?? [])],
    setCookies: [...(item.setCookies ?? [])],
    streaming: item.mustTerminate === true,
    hasDraft,
  };
  if (item.response) dto.status = item.response.status;
  const unavailable = tooLarge ?? (item.response ?? item.request).body?.unavailable;
  if (unavailable !== undefined) dto.bodyUnavailable = unavailable;
  if (item.initiator !== undefined) dto.initiator = structuredClone(item.initiator);
  return dto;
}

export function toInterceptDto(
  state: InterceptState,
  queue: readonly PausedItem[],
  hasDraft: (id: string) => boolean = () => false,
): InterceptSnapshotDto {
  return {
    state: structuredClone(state),
    queue: queue.map((i) => toPausedItemDto(i, hasDraft(i.id))),
  };
}
