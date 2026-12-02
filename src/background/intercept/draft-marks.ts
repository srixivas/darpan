/**
 * Which paused items have an unsent edit, and on which UI surface (`owner`, opaque). Drafts live
 * in each surface; this only lets the others warn before forwarding the original.
 */
export interface DraftMarks {
  /** Whether anything changed. */
  set(id: string, owner: object, edited: boolean): boolean;
  /** Whether an item has a draft, optionally excluding one surface's own mark. */
  has(id: string, excluding?: object): boolean;
  /** Drops the marks of an item that left the queue. */
  clear(id: string): void;
  /** Drops every mark of a surface that went away; whether anything changed. */
  forget(owner: object): boolean;
}

export function createDraftMarks(): DraftMarks {
  const marks = new Map<string, Set<object>>();
  return {
    set(id, owner, edited) {
      const owners = marks.get(id);
      if (edited) {
        if (owners?.has(owner)) return false;
        marks.set(id, (owners ?? new Set()).add(owner));
        return true;
      }
      if (!owners?.delete(owner)) return false;
      if (owners.size === 0) marks.delete(id);
      return true;
    },
    has(id, excluding) {
      const owners = marks.get(id);
      if (!owners) return false;
      return excluding === undefined
        ? owners.size > 0
        : owners.size > Number(owners.has(excluding));
    },
    clear: (id) => void marks.delete(id),
    forget(owner) {
      let any = false;
      for (const [id, owners] of marks) {
        if (!owners.delete(owner)) continue;
        any = true;
        if (owners.size === 0) marks.delete(id);
      }
      return any;
    },
  };
}
