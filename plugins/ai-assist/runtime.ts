import { signal } from "@preact/signals";
import { createAssist, type Assist } from "./assist";
import { createGateway } from "./src/gateway/gateway";
import type { StorageArea } from "./storage";
import { recordUiPluginError } from "../../src/ui/plugins";
import { loadTestHooks } from "./test-hooks";

export const PLUGIN_ID = "ai-assist";

const REQUEST_TIMEOUT_MS = 60_000;
const ANSWER_DEADLINE_MS = 3 * 60_000;

function area(a: chrome.storage.StorageArea): StorageArea {
  return {
    get: (key) => a.get(key),
    getAll: () => a.get(null),
    set: (items) => a.set(items),
    remove: (key) => a.remove(key),
  };
}

/** Set once this page has shown the AI tab; it then stays, so turning off never hides it. */
export const aiTabOpened = signal(false);

/** Set once the plugin state has loaded; null until something in the UI first needs it. */
export const assistState = signal<Assist | null>(null);
let starting: Promise<Assist> | null = null;

/**
 * Creates the plugin state on first use from the UI page. Provider calls run here, in the page,
 * never in the service worker. Loading reads settings only; the token is read once enabled.
 */
export function ensureAssist(): Promise<Assist> {
  starting ??= start().catch((err: unknown) => {
    // Let the next use try again instead of keeping a failed start forever.
    starting = null;
    throw err;
  });
  return starting;
}

/** Runs a plugin task from a UI handler; an unexpected failure shows as plugin state. */
export function guard(task: Promise<unknown>): void {
  task.catch((err: unknown) => recordUiPluginError(PLUGIN_ID, err));
}

async function start(): Promise<Assist> {
  const hooks = await loadTestHooks();
  const assist = createAssist({
    permissions: hooks?.permissions ?? chrome.permissions,
    stores: { session: area(chrome.storage.session), local: area(chrome.storage.local) },
    gateway: createGateway({
      fetch: (url, init) => fetch(url, init),
      timeoutMs: REQUEST_TIMEOUT_MS,
      deadlineMs: ANSWER_DEADLINE_MS,
      ...(hooks?.baseUrl !== undefined ? { baseOverride: hooks.baseUrl } : {}),
    }),
    // Lives as long as the page: the plugin state is created once per page.
    subscribe: (listener) => {
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    },
    onAccessRemoved: (listener) => {
      const onRemoved = (p: chrome.permissions.Permissions) => listener(p.origins ?? []);
      chrome.permissions.onRemoved.addListener(onRemoved);
      return () => chrome.permissions.onRemoved.removeListener(onRemoved);
    },
  });
  await assist.load();
  assistState.value = assist;
  return assist;
}
