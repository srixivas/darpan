import { ICON_ACTIONS, type IconAction, type UiSettingsDto } from "../../shared/dto";

/** Built page path, relative to the extension root. */
export const POPUP_PATH = "src/ui/popup.html";

/** Thin view of chrome.action / chrome.sidePanel; the panel call is absent where unsupported. */
export interface IconApi {
  setPopup(popup: string): Promise<void>;
  setOpenPanelOnActionClick?(on: boolean): Promise<void>;
}

export interface IconStore {
  load(): Promise<unknown>;
  save(mode: IconAction): Promise<void>;
}

const DEFAULT_MODE: IconAction = "popup";
const isMode = (v: unknown): v is IconAction => ICON_ACTIONS.some((m) => m === v);

/** An empty popup is what makes `action.onClicked` (or the side panel) fire instead. */
export async function applyIconAction(mode: IconAction, api: IconApi): Promise<void> {
  await api.setPopup(mode === "popup" ? POPUP_PATH : "");
  await api.setOpenPanelOnActionClick?.(mode === "sidepanel");
}

export interface IconActionController {
  /** Loads the stored mode and applies it; run on SW start, onStartup and onInstalled. */
  start(): Promise<void>;
  set(mode: IconAction): Promise<void>;
  get(): UiSettingsDto;
  /** The mode once the stored value has been read. */
  current(): Promise<IconAction>;
}

export function createIconAction(deps: {
  api: IconApi;
  store: IconStore;
  log: (msg: string, err: unknown) => void;
}): IconActionController {
  const { api, store, log } = deps;
  let mode: IconAction = DEFAULT_MODE;
  let loaded!: () => void;
  const ready = new Promise<void>((r) => (loaded = r));

  return {
    async start() {
      const stored = await store.load().catch((err: unknown) => {
        log("loading ui settings failed", err);
        return undefined;
      });
      const raw = typeof stored === "object" && stored !== null ? stored : {};
      const value = (raw as { iconAction?: unknown }).iconAction;
      mode = isMode(value) ? value : DEFAULT_MODE;
      loaded();
      await applyIconAction(mode, api).catch((err: unknown) =>
        log("applying icon action failed", err),
      );
    },
    async set(next) {
      await applyIconAction(next, api);
      mode = next;
      await store.save(next);
    },
    get: () => ({ iconAction: mode }),
    current: async () => (await ready, mode),
  };
}
