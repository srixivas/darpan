import type { PermissionsApi } from "./permissions";

/**
 * End-to-end test seam. Only `npm run test:e2e` builds keep this code: they use mode "test" and
 * set VITE_DARPAN_AI_TEST_HOOKS=1, and write to dist-e2e/. In every other build the constant is
 * false and the bundler drops the body, so a stray .env alone cannot turn it on, and a shipped
 * extension can never be pointed at another host. zip-dist refuses a dist/ that contains it.
 */
const TEST_HOOKS =
  import.meta.env.MODE === "test" && import.meta.env.VITE_DARPAN_AI_TEST_HOOKS === "1";

export type TestHooks = { baseUrl?: string; permissions: PermissionsApi };

let panelThrows = false;

/** Test builds only: lets an e2e prove a failing plugin panel cannot take the app down. */
export function testPanelShouldThrow(): boolean {
  return TEST_HOOKS && panelThrows;
}

const HOOKS_KEY = "aiAssistTestHooks";
const LOG_KEY = "aiAssistTestPermissionLog";
// Shared by every page, like real grants.
const GRANTED_KEY = "aiAssistTestGranted";

async function granted(): Promise<Set<string>> {
  const raw: unknown = (await chrome.storage.local.get(GRANTED_KEY))[GRANTED_KEY];
  return new Set(Array.isArray(raw) ? raw.filter((o): o is string => typeof o === "string") : []);
}

async function setGranted(next: Set<string>): Promise<void> {
  await chrome.storage.local.set({ [GRANTED_KEY]: [...next] });
}

async function log(entry: string): Promise<void> {
  const prev = (await chrome.storage.local.get(LOG_KEY))[LOG_KEY];
  const list = Array.isArray(prev) ? prev : [];
  await chrome.storage.local.set({ [LOG_KEY]: [...list, entry] });
}

export async function loadTestHooks(): Promise<TestHooks | null> {
  if (!TEST_HOOKS) return null;
  const raw = (await chrome.storage.local.get(HOOKS_KEY))[HOOKS_KEY] as
    { baseUrl?: unknown; fakePermissions?: unknown; throwInPanel?: unknown } | undefined;
  if (!raw) return null;
  const baseUrl =
    typeof raw.baseUrl === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(raw.baseUrl)
      ? raw.baseUrl
      : undefined;
  panelThrows = raw.throwInPanel === true;
  if (baseUrl === undefined && raw.fakePermissions !== true) return null;
  // Headless Chrome cannot answer the permission prompt, so record what would be asked instead.
  return {
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    permissions: {
      request: async ({ origins }) => {
        await log(`request ${origins.join(",")}`);
        const g = await granted();
        origins.forEach((o) => g.add(o));
        await setGranted(g);
        return true;
      },
      remove: async ({ origins }) => {
        await log(`remove ${origins.join(",")}`);
        const g = await granted();
        origins.forEach((o) => g.delete(o));
        await setGranted(g);
        return true;
      },
      contains: async ({ origins }) => {
        const g = await granted();
        return origins.every((o) => g.has(o));
      },
    },
  };
}
