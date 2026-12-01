import type { IconAction } from "../../../shared/dto";

/** The background may substitute a mode (no side panel API); say so instead of hiding it. */
export function iconActionNote(requested: IconAction | null, effective: IconAction): string | null {
  if (requested === null || requested === effective) return null;
  return `${requested === "sidepanel" ? "Side panel" : requested} is not available in this browser; the icon opens the ${effective} instead.`;
}
