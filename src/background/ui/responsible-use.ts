import {
  ACK_STORAGE_KEY,
  CURRENT_ACK_VERSION,
  needsAck,
  type ResponsibleUseAck,
} from "../../shared/responsible-use/ack";

export interface ResponsibleUseStore {
  load(): Promise<unknown>;
  save(ack: ResponsibleUseAck): Promise<void>;
}

export interface ResponsibleUseController {
  load(): Promise<void>;
  isAcked(): boolean;
  accept(version: number): Promise<void>;
}

export function chromeResponsibleUseStore(): ResponsibleUseStore {
  return {
    async load() {
      return (await chrome.storage.local.get(ACK_STORAGE_KEY))[ACK_STORAGE_KEY];
    },
    save: (ack: ResponsibleUseAck) => chrome.storage.local.set({ [ACK_STORAGE_KEY]: ack }),
  };
}

export function createResponsibleUse(deps?: {
  store?: ResponsibleUseStore;
  now?: () => number;
  currentVersion?: number;
  log?: (msg: string, err: unknown) => void;
}): ResponsibleUseController {
  const store = deps?.store ?? chromeResponsibleUseStore();
  const now = deps?.now ?? (() => Date.now());
  const currentVersion = deps?.currentVersion ?? CURRENT_ACK_VERSION;
  const log = deps?.log ?? ((msg, err) => console.warn(`[darpan] ${msg}`, err));

  let acked = false;
  let chain: Promise<void> = Promise.resolve();
  const queue = (task: () => Promise<void>): Promise<void> => {
    const run = chain.then(task);
    chain = run.catch(() => undefined);
    return run;
  };

  return {
    load: () =>
      queue(async () => {
        const stored = await store.load().catch((err: unknown) => {
          log("loading responsible-use acknowledgement failed", err);
          return undefined;
        });
        acked = !needsAck(stored, currentVersion);
      }),
    isAcked: () => acked,
    accept: (version) =>
      queue(async () => {
        if (!Number.isSafeInteger(version) || version < currentVersion) {
          throw new Error("Invalid acknowledgement version.");
        }
        await store.save({ ackVersion: version, ackedAt: now() });
        acked = true;
      }),
  };
}
