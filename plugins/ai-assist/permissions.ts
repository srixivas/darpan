/** The subset of `chrome.permissions` the plugin uses, injectable for tests. */
export type PermissionsApi = {
  request(p: { origins: string[] }): Promise<boolean>;
  remove(p: { origins: string[] }): Promise<boolean>;
  contains(p: { origins: string[] }): Promise<boolean>;
};

export type AccessResult = { ok: true } | { ok: false; error: string };

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Asks Chrome for exactly these hosts (one provider's). Must run from a user gesture: call it
 * before any other await in the click handler so the activation is still live.
 */
export async function requestAccess(
  api: PermissionsApi,
  origins: readonly string[],
): Promise<AccessResult> {
  if (origins.length === 0) return { ok: false, error: "Nothing to request for this setting" };
  try {
    const granted = await api.request({ origins: [...origins] });
    return granted ? { ok: true } : { ok: false, error: "Permission was not granted" };
  } catch (err) {
    return { ok: false, error: message(err) };
  }
}

export async function revokeAccess(api: PermissionsApi, origins: readonly string[]): Promise<void> {
  if (origins.length === 0) return;
  try {
    await api.remove({ origins: [...origins] });
  } catch {
    // Already gone or never granted: either way nothing is left to revoke.
  }
}

export async function hasAccess(api: PermissionsApi, origins: readonly string[]): Promise<boolean> {
  if (origins.length === 0) return false;
  try {
    return await api.contains({ origins: [...origins] });
  } catch {
    return false;
  }
}
