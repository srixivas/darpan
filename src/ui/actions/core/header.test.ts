import { describe, expect, it, vi } from "vitest";
import { openDashboardAction, openSidePanelAction } from "./header";

vi.mock("../../state/open-surface", () => ({
  openSurface: vi.fn(),
  sidePanelSupported: vi.fn(() => true),
}));

import { openSurface, sidePanelSupported } from "../../state/open-surface";

describe("header core actions", () => {
  it("enables Side panel on dashboard/popup when supported and disables on sidepanel", () => {
    vi.mocked(sidePanelSupported).mockReturnValue(true);
    expect(openSidePanelAction.enabled({ surface: "header", hostSurface: "dashboard" })).toEqual({
      ok: true,
    });
    expect(openSidePanelAction.enabled({ surface: "header", hostSurface: "popup" })).toEqual({
      ok: true,
    });
    expect(openSidePanelAction.enabled({ surface: "header", hostSurface: "sidepanel" }).ok).toBe(
      false,
    );

    vi.mocked(sidePanelSupported).mockReturnValue(false);
    expect(openSidePanelAction.enabled({ surface: "header", hostSurface: "dashboard" }).ok).toBe(
      false,
    );
  });

  it("enables Dashboard on sidepanel/popup and invokes openSurface", () => {
    expect(openDashboardAction.enabled({ surface: "header", hostSurface: "sidepanel" })).toEqual({
      ok: true,
    });
    expect(openDashboardAction.enabled({ surface: "header", hostSurface: "dashboard" }).ok).toBe(
      false,
    );

    void openDashboardAction.run({ surface: "header", hostSurface: "popup" });
    expect(openSurface).toHaveBeenCalledWith("dashboard");
  });
});
