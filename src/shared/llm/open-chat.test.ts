import { describe, expect, it, vi } from "vitest";
import { CHAT_TARGETS, openChat } from "./open-chat";

describe("openChat", () => {
  it.each(CHAT_TARGETS)("$id creates a tab at a bare base URL", ({ id, url }) => {
    const create = vi.fn();
    openChat(id, create);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ url });
    expect(url).toMatch(/^https:\/\/[a-z.]+\/$/);
    expect(url).not.toMatch(/[?#=&]/);
    expect(url.endsWith("/")).toBe(true);
  });

  it("covers Claude, ChatGPT and Gemini", () => {
    expect(CHAT_TARGETS.map((t) => t.url)).toEqual([
      "https://claude.ai/",
      "https://chatgpt.com/",
      "https://gemini.google.com/",
    ]);
  });
});
