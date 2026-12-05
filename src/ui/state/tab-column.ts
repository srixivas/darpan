import { signal } from "@preact/signals";

/** Pane width above which the column fits; keep in step with the container query in history.css. */
export const TAB_COLUMN_MIN_WIDTH = 1414;

const KEY = "darpan.history.tabColumn";

/** Whether History shows the Tab column. It also drops out by itself when the pane is narrow. */
export const showTabColumn = signal(true);

export async function loadTabColumn(): Promise<void> {
  try {
    const got = await chrome.storage.local.get(KEY);
    if (typeof got[KEY] === "boolean") showTabColumn.value = got[KEY];
  } catch {
    // Keep the default; the choice just will not persist.
  }
}

export async function setTabColumn(show: boolean): Promise<void> {
  showTabColumn.value = show;
  try {
    await chrome.storage.local.set({ [KEY]: show });
  } catch {
    // The toggle still works for this session.
  }
}
