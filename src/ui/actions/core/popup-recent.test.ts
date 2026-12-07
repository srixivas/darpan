import { describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../../shared/dto";
import { popupInspectHistoryAction, popupOpenInRepeaterAction } from "./popup-recent";

const SUMMARY: HistorySummaryDto = {
  id: 42,
  requestId: "r42",
  method: "GET",
  url: "https://example.com/recent",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  status: 200,
  contextType: "page",
  flags: {
    preflight: false,
    fromCache: false,
    redirected: false,
    requestBodyIncomplete: false,
    intercepted: false,
    edited: false,
    responseEdited: false,
  },
};

describe("popup-recent core actions", () => {
  it("enables on popup-recent and disables on other surfaces", () => {
    expect(
      popupOpenInRepeaterAction.enabled({ surface: "popup-recent", summary: SUMMARY }),
    ).toEqual({
      ok: true,
    });
    expect(
      popupInspectHistoryAction.enabled({ surface: "popup-recent", summary: SUMMARY }),
    ).toEqual({
      ok: true,
    });
    expect(popupOpenInRepeaterAction.enabled({ surface: "header", hostSurface: "popup" }).ok).toBe(
      false,
    );
    expect(popupInspectHistoryAction.enabled({ surface: "header", hostSurface: "popup" }).ok).toBe(
      false,
    );
  });
});
