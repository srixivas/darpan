import type { Surface, SessionStateDto } from "../../shared/dto";

export type Layout = "wide" | "narrow" | "compact";

/** Width at or below which the dashboard collapses to the narrow layout. */
export const NARROW_MAX = 560;
/** A docked side panel can be resized; it stays narrow until it is clearly dashboard-sized. */
export const SIDEPANEL_NARROW_MAX = 720;

/** The width decides, so a resized panel or window adapts; the popup is always its own compact view. */
export function pickLayout(surface: Surface, width: number): Layout {
  if (surface === "popup") return "compact";
  if (width <= 0) return surface === "sidepanel" ? "narrow" : "wide";
  const max = surface === "sidepanel" ? SIDEPANEL_NARROW_MAX : NARROW_MAX;
  return width <= max ? "narrow" : "wide";
}

export type ActiveTab = { id: number; title: string; url: string };

export type TabRelation =
  | { kind: "no-tab" }
  | { kind: "busy" }
  | { kind: "here" }
  | { kind: "free" }
  | { kind: "elsewhere"; title: string };

/** How the browser's active tab relates to the debugger session; never implies an auto-switch. */
export function tabRelation(active: ActiveTab | null, s: SessionStateDto): TabRelation {
  if (s.kind === "attaching") return { kind: "busy" };
  if (s.kind === "attached") {
    if (active?.id === s.tabId) return { kind: "here" };
    return { kind: "elsewhere", title: s.title || s.url };
  }
  return active ? { kind: "free" } : { kind: "no-tab" };
}

export function isAttachableUrl(url: string): boolean {
  return /^https?:/.test(url);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
