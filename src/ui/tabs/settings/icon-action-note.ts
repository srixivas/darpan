import type { IconAction } from "../../../shared/dto";

export const ICON_ACTION_LABELS: Record<IconAction, string> = {
  popup: "Popup",
  sidepanel: "Side panel",
  dashboard: "Dashboard",
};

/** The background may substitute a mode (no side panel API); say so instead of hiding it. */
export function iconActionNote(requested: IconAction | null, effective: IconAction): string | null {
  if (requested === null || requested === effective) return null;
  const [want, got] = [ICON_ACTION_LABELS[requested], ICON_ACTION_LABELS[effective]];
  return `${want} is not available in this browser; the icon opens the ${got} instead.`;
}
