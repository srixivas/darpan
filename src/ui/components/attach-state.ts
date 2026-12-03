import type { DetachReason, SessionStateDto } from "../../shared/dto";

const REASONS: Record<DetachReason, string> = {
  user: "detached by user",
  "tab-closed": "tab closed",
  restricted: "page is restricted",
  replaced: "debugger taken by another client",
  "user-canceled": "debugging was cancelled from the browser's banner",
  devtools: "DevTools took over the debugger",
  discarded: "tab discarded by the browser, reattach to reload it",
  unknown: "the browser ended the session",
};

export function describeSession(s: SessionStateDto): string {
  switch (s.kind) {
    case "detached":
      return s.reason ? `detached (${REASONS[s.reason]})` : "detached";
    case "attaching":
      return `attaching to tab ${s.tabId}…`;
    case "attached":
      return `attached: ${s.title || s.url}`;
    case "error":
      return `error: ${s.message}`;
  }
}
