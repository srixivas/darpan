import type { InterceptMark } from "./types";

/** Fetch.requestPaused can precede requestWillBeSent; bounded so unmatched marks can't accumulate. */
const MAX_EARLY_MARKS = 256;

export type MergedMark = { intercepted: true; edited: boolean; responseEdited: boolean };

/**
 * Marks only ever add: an edit is never downgraded by a later unedited mark. The one exception is
 * an explicit `responseEdited: false`, sent when a response edit failed and the original went out.
 */
export function mergeMarks(a: InterceptMark, b: InterceptMark): MergedMark {
  return {
    intercepted: true,
    edited: !!a.edited || !!b.edited,
    responseEdited: b.responseEdited === false ? false : !!a.responseEdited || !!b.responseEdited,
  };
}

/** Marks waiting for the entry of their requestId to appear. */
export function createEarlyMarks() {
  const marks = new Map<string, MergedMark>();
  return {
    add(requestId: string, mark: InterceptMark): void {
      const merged = mergeMarks(marks.get(requestId) ?? {}, mark);
      marks.delete(requestId);
      while (marks.size >= MAX_EARLY_MARKS) marks.delete(marks.keys().next().value as string);
      marks.set(requestId, merged);
    },
    take(requestId: string): MergedMark | undefined {
      const m = marks.get(requestId);
      marks.delete(requestId);
      return m;
    },
    clear: (): void => marks.clear(),
  };
}
