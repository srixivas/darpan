import { SURFACES, type Surface } from "../../shared/dto";

const PAGES: Record<string, Surface> = {
  "popup.html": "popup",
  "sidepanel.html": "sidepanel",
};

/** `?surface=` wins (e2e loads pages by URL in a tab); otherwise the page name decides. */
// `?surface=` is a label for e2e and layout only; trust comes from the sender URL, not this.
export function detectSurface(pathname: string, search: string): Surface {
  const asked = new URLSearchParams(search).get("surface");
  const named = SURFACES.find((s) => s === asked);
  if (named) return named;
  return PAGES[pathname.split("/").pop() ?? ""] ?? "dashboard";
}
