import type { HistoryEntryDto, HistorySummaryDto, SessionStateDto } from "../shared/dto";
import type { HistoryEntry, HistorySummary } from "./capture/types";
import type { SessionState } from "./session/state";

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
