/** Where the dashboard page lives, relative to the extension root. */
export const DASHBOARD_PATH = "src/ui/index.html";

/** A target inside the dashboard, carried in the URL hash so routing never reloads the page. */
export type DashboardRoute = {
  section?: string;
  /** With `nonce`: open this history entry in Repeater. */
  entryId?: number;
  nonce?: string;
};

const MAX_NONCE = 100;

function parseParams(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of raw.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? "" : part.slice(eq + 1);
    try {
      out.set(decodeURIComponent(key), decodeURIComponent(value));
    } catch {
      // A malformed escape is dropped, not fatal: the route just loses that field.
    }
  }
  return out;
}

export function buildDashboardHash(route: DashboardRoute): string {
  const parts: string[] = [];
  if (route.section) parts.push(`section=${encodeURIComponent(route.section)}`);
  if (route.entryId !== undefined && route.nonce) {
    parts.push(`entry=${route.entryId}`, `n=${encodeURIComponent(route.nonce)}`);
  }
  return parts.length ? `#${parts.join("&")}` : "";
}

export function parseDashboardHash(hash: string): DashboardRoute {
  const p = parseParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const route: DashboardRoute = {};
  const section = p.get("section");
  if (section) route.section = section;
  const entry = p.get("entry");
  const nonce = p.get("n");
  if (entry !== undefined && /^\d{1,15}$/.test(entry) && nonce && nonce.length <= MAX_NONCE) {
    route.entryId = Number(entry);
    route.nonce = nonce;
  }
  return route;
}

/**
 * True for the real dashboard tab: the dashboard path under this extension, any hash, and no
 * `?surface=` override (e2e loads the other surfaces by URL and they must not be taken over).
 */
export function isDashboardUrl(url: string, base: string): boolean {
  const target = `${base}${DASHBOARD_PATH}`;
  if (!url.startsWith(target)) return false;
  const rest = url.slice(target.length);
  if (rest === "" || rest.startsWith("#")) return true;
  if (!rest.startsWith("?")) return false;
  return !parseParams(rest.slice(1).split("#")[0] ?? "").has("surface");
}

export type DashboardTabInfo = {
  incognito?: boolean | undefined;
  id?: number | undefined;
  windowId: number;
  url?: string | undefined;
};

/** The few tab/window calls the opener needs, so tests can fake them. */
export interface DashboardOpenerApi {
  /** Extension root URL, ending in "/". */
  baseUrl: string;
  query(urlPattern: string): Promise<DashboardTabInfo[]>;
  /** The window the click came from; its incognito state decides which dashboards qualify. */
  currentWindow(): Promise<
    { id?: number | undefined; incognito?: boolean | undefined } | undefined
  >;
  activate(tabId: number, url?: string): Promise<unknown>;
  focusWindow(windowId: number): Promise<unknown>;
  create(url: string, windowId?: number): Promise<unknown>;
}

/**
 * Reuses the dashboard tab (preferring the current window), focusing it and routing in place; it
 * creates a tab only when none exists or the existing one vanished. Resolves to whether a
 * dashboard is now showing.
 */
export async function openDashboardWith(
  api: DashboardOpenerApi,
  route: DashboardRoute = {},
): Promise<boolean> {
  const hash = buildDashboardHash(route);
  const url = `${api.baseUrl}${DASHBOARD_PATH}${hash}`;
  try {
    const current = await api.currentWindow().catch(() => undefined);
    const incognito = current?.incognito === true;
    // An incognito click must not pull the user into a normal window's dashboard, or the reverse.
    const found = (await api.query(`${api.baseUrl}${DASHBOARD_PATH}*`)).filter(
      (t) =>
        t.id !== undefined &&
        isDashboardUrl(t.url ?? "", api.baseUrl) &&
        (t.incognito === true) === incognito,
    );
    const existing = found.find((t) => t.windowId === current?.id) ?? found[0];
    if (existing?.id !== undefined) {
      try {
        // Keep the tab's own query so only the fragment changes (no reload).
        const own = (existing.url ?? "").split("#")[0];
        await api.activate(existing.id, hash ? `${own}${hash}` : undefined);
        await api.focusWindow(existing.windowId).catch(() => undefined);
        return true;
      } catch {
        // The tab closed between the lookup and the update: fall through and create one.
      }
    }
    await api.create(url, current?.id);
    return true;
  } catch {
    return false;
  }
}
