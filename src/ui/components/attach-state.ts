import type { SessionStateDto } from "../../shared/dto";

const REASONS: Record<string, string> = {
  user: "detached by user",
  "tab-closed": "tab closed",
  restricted: "page is restricted",
  replaced: "debugger taken by another client",
};

export function describeSession(s: SessionStateDto): string {
  switch (s.kind) {
    case "detached":
      return s.reason ? `detached (${REASONS[s.reason] ?? s.reason})` : "detached";
    case "attaching":
      return `attaching to tab ${s.tabId}…`;
    case "attached":
      return `attached: ${s.title || s.url}`;
    case "error":
      return `error: ${s.message}`;
  }
}
