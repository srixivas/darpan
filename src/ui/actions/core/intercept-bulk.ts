import { dropMany, forwardMany } from "../../state/intercept-actions";
import { ENABLED, disabledBecause, type ActionDef, type ActionEnabledResult } from "../types";

export const FORWARD_ALL_ACTION_ID = "intercept.forwardAll";
export const FORWARD_SELECTED_ACTION_ID = "intercept.forwardSelected";
export const DROP_SELECTED_ACTION_ID = "intercept.dropSelected";
export const FORWARD_MATCHING_ACTION_ID = "intercept.forwardMatching";
export const DROP_MATCHING_ACTION_ID = "intercept.dropMatching";

function matchingEnabled(filterText: string, matchingCount: number): ActionEnabledResult {
  if (filterText.trim() === "") return disabledBecause("Type a filter first");
  if (matchingCount === 0) return disabledBecause("Nothing matches");
  return ENABLED;
}

export const forwardAllAction: ActionDef = {
  id: FORWARD_ALL_ACTION_ID,
  label: (ctx) =>
    ctx.surface === "intercept-queue" ? `Forward all (${ctx.totalCount})` : "Forward all",
  description: "Forward everything paused; also turns request interception off",
  icon: "⏩",
  group: "Send",
  priority: 10,
  surfaces: ["intercept-queue"],
  secondary: true,
  testId: "forward-all-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-queue") return disabledBecause("Unavailable on this surface");
    return ctx.totalCount > 0 ? ENABLED : disabledBecause("Nothing is paused");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-queue") {
      forwardMany([...ctx.allIds()], true);
    }
  },
};

export const forwardSelectedAction: ActionDef = {
  id: FORWARD_SELECTED_ACTION_ID,
  label: (ctx) =>
    ctx.surface === "intercept-queue"
      ? `Forward selected (${ctx.selectedIds.length})`
      : "Forward selected",
  icon: "☑",
  group: "Send",
  priority: 20,
  surfaces: ["intercept-queue"],
  secondary: true,
  testId: "forward-selected-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-queue") return disabledBecause("Unavailable on this surface");
    return ctx.selectedIds.length > 0 ? ENABLED : disabledBecause("Tick items first");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-queue") {
      forwardMany([...ctx.selectedIds]);
    }
  },
};

export const dropSelectedAction: ActionDef = {
  id: DROP_SELECTED_ACTION_ID,
  label: "Drop selected",
  icon: "✕",
  group: "Danger",
  priority: 10,
  surfaces: ["intercept-queue"],
  danger: true,
  testId: "drop-selected-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-queue") return disabledBecause("Unavailable on this surface");
    return ctx.selectedIds.length > 0 ? ENABLED : disabledBecause("Tick items first");
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-queue") {
      dropMany([...ctx.selectedIds]);
    }
  },
};

export const forwardMatchingAction: ActionDef = {
  id: FORWARD_MATCHING_ACTION_ID,
  label: (ctx) =>
    ctx.surface === "intercept-queue"
      ? `Forward matching (${ctx.matchingIds.length})`
      : "Forward matching",
  icon: "⧩",
  group: "Send",
  priority: 30,
  surfaces: ["intercept-queue"],
  secondary: true,
  testId: "forward-matching-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-queue") return disabledBecause("Unavailable on this surface");
    return matchingEnabled(ctx.filterText, ctx.matchingIds.length);
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-queue") {
      forwardMany([...ctx.matchingIds]);
    }
  },
};

export const dropMatchingAction: ActionDef = {
  id: DROP_MATCHING_ACTION_ID,
  label: "Drop matching",
  icon: "✕",
  group: "Danger",
  priority: 20,
  surfaces: ["intercept-queue"],
  danger: true,
  testId: "drop-matching-button",
  enabled: (ctx) => {
    if (ctx.surface !== "intercept-queue") return disabledBecause("Unavailable on this surface");
    return matchingEnabled(ctx.filterText, ctx.matchingIds.length);
  },
  run: (ctx) => {
    if (ctx.surface === "intercept-queue") {
      dropMany([...ctx.matchingIds]);
    }
  },
};
