/** Blank chat pages only: captured data never goes into a URL, query, fragment or form. */
export const CHAT_TARGETS = [
  { id: "claude", label: "Claude", url: "https://claude.ai/" },
  { id: "chatgpt", label: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "gemini", label: "Gemini", url: "https://gemini.google.com/" },
] as const;

export type ChatTargetId = (typeof CHAT_TARGETS)[number]["id"];

export function chatUrl(id: ChatTargetId): string {
  const target = CHAT_TARGETS.find((t) => t.id === id);
  if (!target) throw new Error(`unknown chat target: ${id}`);
  return target.url;
}

/** Opens the blank chat in a new tab; the user pastes from the clipboard. */
export function openChat(id: ChatTargetId, create: (props: { url: string }) => unknown): void {
  create({ url: chatUrl(id) });
}
