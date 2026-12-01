import { describe, expect, it } from "vitest";
import { detectSurface } from "./surface";

describe("detectSurface", () => {
  it.each([
    ["/src/ui/popup.html", "", "popup"],
    ["/src/ui/sidepanel.html", "", "sidepanel"],
    ["/src/ui/index.html", "", "dashboard"],
    ["/src/ui/index.html", "?surface=popup", "popup"],
    ["/src/ui/popup.html", "?surface=sidepanel", "sidepanel"],
    ["/src/ui/popup.html", "?surface=bogus", "popup"],
    ["/", "", "dashboard"],
  ] as const)("%s%s is %s", (path, search, expected) => {
    expect(detectSurface(path, search)).toBe(expected);
  });
});
