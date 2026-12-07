import { providerOrigin, type ProviderId } from "./providers";

/** The subset of `chrome.permissions` the plugin uses, injectable for tests. */
export type PermissionsApi = {
  request(p: { origins: string[] }): Promise<boolean>;
  remove(p: { origins: string[] }): Promise<boolean>;
  contains(p: { origins: string[] }): Promise<boolean>;
};

export type AccessResult = { ok: true } | { ok: false; error: string };

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Asks Chrome for the one host this provider needs. Must run from a user gesture: call it before
 * any other await in the click handler so the activation is still live.
 */
export async function requestProviderAccess(
  api: PermissionsApi,
  id: ProviderId,
): Promise<AccessResult> {
  try {
    const granted = await api.request({ origins: [providerOrigin(id)] });
    return granted ? { ok: true } : { ok: false, error: "Permission was not granted" };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

export async function revokeProviderAccess(api: PermissionsApi, id: ProviderId): Promise<void> {
  try {
    await api.remove({ origins: [providerOrigin(id)] });
  } catch {
    // Already gone or never granted: either way nothing is left to revoke.
  }
}

export async function hasProviderAccess(api: PermissionsApi, id: ProviderId): Promise<boolean> {
  try {
    return await api.contains({ origins: [providerOrigin(id)] });
  } catch {
    return false;
  }
}
