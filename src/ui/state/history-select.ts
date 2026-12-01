import { signal } from "@preact/signals";

/** The History selection, shared so another surface's request (popup click) can move it. */
export const selectedHistoryId = signal<number | null>(null);
