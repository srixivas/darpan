import { openSurface, sidePanelSupported } from "../../state/open-surface";
import { ENABLED, disabledBecause, type ActionDef } from "../types";

export const OPEN_SIDEPANEL_ACTION_ID = "header.openSidePanel";
export const OPEN_DASHBOARD_ACTION_ID = "header.openDashboard";

export const openSidePanelAction: ActionDef = {
  id: OPEN_SIDEPANEL_ACTION_ID,
  label: "Side panel",
  description: "Open side panel",
  icon: "◫",
  group: "Inspect",
  priority: 10,
  surfaces: ["header"],
  variant: "ghost",
  testId: "open-sidepanel",
  enabled: (ctx) => {
    if (ctx.surface !== "header") return disabledBecause("Unavailable on this surface");
    if (ctx.hostSurface === "sidepanel") return disabledBecause("Already in side panel");
    if (!sidePanelSupported()) return disabledBecause("Side panel is not supported");
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "header") {
      void openSurface("sidepanel");
    }
  },
};

export const openDashboardAction: ActionDef = {
  id: OPEN_DASHBOARD_ACTION_ID,
  label: "Dashboard",
  description: "Open full dashboard",
  icon: "⧉",
  group: "Inspect",
  priority: 20,
  surfaces: ["header"],
  variant: "ghost",
  testId: "open-dashboard",
  enabled: (ctx) => {
    if (ctx.surface !== "header") return disabledBecause("Unavailable on this surface");
    if (ctx.hostSurface === "dashboard") return disabledBecause("Already in dashboard");
    return ENABLED;
  },
  run: (ctx) => {
    if (ctx.surface === "header") {
      void openSurface("dashboard");
    }
  },
};
