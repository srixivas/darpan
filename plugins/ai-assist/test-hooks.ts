import type { PermissionsApi } from "./permissions";

/**
 * End-to-end test seam. Only builds made with VITE_DARPAN_AI_TEST_HOOKS=1 (npm run test:e2e) keep
 * this code; in every other build the constant is false and the bundler drops the body, so a
 * shipped extension can never be pointed at another host.
 */
const TEST_HOOKS = import.meta.env.VITE_DARPAN_AI_TEST_HOOKS === "1";

export type TestHooks = { baseUrl: string; permissions: PermissionsApi };

const HOOKS_KEY = "aiAssistTestHooks";
const LOG_KEY = "aiAssistTestPermissionLog";

async function log(entry: string): Promise<void> {
  const prev = (await chrome.storage.local.get(LOG_KEY))[LOG_KEY];
  const list = Array.isArray(prev) ? prev : [];
  await chrome.storage.local.set({ [LOG_KEY]: [...list, entry] });
}

export async function loadTestHooks(): Promise<TestHooks | null> {
  if (!TEST_HOOKS) return null;
  const raw: unknown = (await chrome.storage.local.get(HOOKS_KEY))[HOOKS_KEY];
  const baseUrl = (raw as { baseUrl?: unknown } | undefined)?.baseUrl;
  if (typeof baseUrl !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)) return null;
  // Headless Chrome cannot answer the permission prompt, so record what would be asked instead.
  const granted = new Set<string>();
  return {
    baseUrl,
    permissions: {
      request: async ({ origins }) => {
        await log(`request ${origins.join(",")}`);
        origins.forEach((o) => granted.add(o));
        return true;
      },
      remove: async ({ origins }) => {
        await log(`remove ${origins.join(",")}`);
        origins.forEach((o) => granted.delete(o));
        return true;
      },
      contains: async ({ origins }) => origins.every((o) => granted.has(o)),
    },
  };
}
