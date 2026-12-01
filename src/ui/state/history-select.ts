import { signal } from "@preact/signals";

/** The History selection, shared so another surface's request (popup click) can move it. */
export const selectedHistoryId = signal<number | null>(null);

/** Set when another surface asks to see the selected entry; History consumes it to open its drawer. */
export const drawerRequested = signal(false);
