export type MarkerSecretStore = {
  read(): Promise<string | undefined>;
  write(value: string): Promise<void>;
};

export interface MarkerSecret {
  get(): Promise<string>;
  /** The secret once loaded, else null (nothing can carry it before it exists). */
  peek(): string | null;
}

const SECRET_KEY = "darpan.markerSecret";
const SHAPE = /^[0-9a-f]{32}$/;

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A per-browser-session secret that prefixes every Repeater marker. Pages cannot read it, so a page
 * URL that merely contains the marker param is never mistaken for one of ours. It lives in
 * storage.session so a restarted worker still recognises markers of requests it no longer tracks.
 */
export function createMarkerSecret(store: MarkerSecretStore): MarkerSecret {
  let value: string | null = null;
  let loading: Promise<string> | null = null;

  async function load(): Promise<string> {
    const stored = await store.read().catch(() => undefined);
    if (stored !== undefined && SHAPE.test(stored)) return stored;
    const fresh = randomSecret();
    await store.write(fresh);
    return fresh;
  }

  return {
    get() {
      loading ??= load().then(
        (s) => (value = s),
        (err: unknown) => {
          loading = null;
          throw err;
        },
      );
      return loading;
    },
    peek: () => value,
  };
}

/** chrome.storage.session: survives a service-worker restart, cleared on browser restart. */
export function chromeMarkerSecretStore(): MarkerSecretStore {
  return {
    async read() {
      const got = await chrome.storage.session.get(SECRET_KEY);
      const v: unknown = got[SECRET_KEY];
      return typeof v === "string" ? v : undefined;
    },
    write: (value) => chrome.storage.session.set({ [SECRET_KEY]: value }),
  };
}
