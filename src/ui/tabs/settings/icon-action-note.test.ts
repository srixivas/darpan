import { describe, expect, it } from "vitest";
import { iconActionNote } from "./icon-action-note";

describe("iconActionNote", () => {
  it("is silent when the request took effect", () =>
    expect(iconActionNote("popup", "popup")).toBeNull());
  it("is silent before anything was requested", () =>
    expect(iconActionNote(null, "popup")).toBeNull());
  it("explains a fallback", () =>
    expect(iconActionNote("sidepanel", "dashboard")).toMatch(/dashboard/i));
});
