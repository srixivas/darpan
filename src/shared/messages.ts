/** Name of the long-lived port the UI page opens to the service worker. */
export const PORT_NAME = "darpan-ui";

export type UiToBg = { type: "ping" };
export type BgToUi = { type: "pong"; version: string };

const UI_TO_BG_TYPES = new Set<UiToBg["type"]>(["ping"]);

export function isUiToBg(value: unknown): value is UiToBg {
  if (typeof value !== "object" || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return typeof type === "string" && UI_TO_BG_TYPES.has(type as UiToBg["type"]);
}
