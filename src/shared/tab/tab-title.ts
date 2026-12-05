/** Longest tab title kept on a history row; rows stay small and a title is only a hint. */
export const MAX_TAB_TITLE_CHARS = 80;

/** Collapses whitespace (titles may hold newlines) and caps the length. Returns undefined when empty. */
export function clampTabTitle(title: string): string | undefined {
  const flat = title.replace(/\s+/g, " ").trim();
  if (flat === "") return undefined;
  return flat.length > MAX_TAB_TITLE_CHARS ? `${flat.slice(0, MAX_TAB_TITLE_CHARS - 1)}…` : flat;
}
