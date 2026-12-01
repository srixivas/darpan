import { defaultKeymap, historyKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import type { KeyBinding } from "@codemirror/view";

const names = (b: KeyBinding): string[] =>
  [b.key, b.mac, b.win, b.linux].filter((k): k is string => typeof k === "string");

/**
 * Editing, history and search bindings minus anything on Enter (forward shortcuts and our own
 * newline binding) and Mod-d (drop), so a handled key never reaches the shortcut layer.
 */
export const editorKeymap: readonly KeyBinding[] = [
  ...defaultKeymap,
  ...historyKeymap,
  ...searchKeymap,
].filter((b) => !names(b).some((k) => /Enter$/.test(k) || k === "Mod-d"));
