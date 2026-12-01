import { defaultKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { describe, expect, it } from "vitest";
import { editorKeymap } from "./raw-keys";

describe("editorKeymap", () => {
  it("keeps editing bindings but none that collide with the intercept shortcuts", () => {
    const keys = editorKeymap.flatMap((b) => [b.key, b.mac, b.win, b.linux]).filter(Boolean);
    expect(keys.some((k) => /Enter/.test(k as string))).toBe(false);
    expect(keys).not.toContain("Mod-d");
    expect(editorKeymap.length).toBeGreaterThan(20);
    expect(editorKeymap.length).toBeLessThan(defaultKeymap.length + searchKeymap.length + 10);
  });
});
