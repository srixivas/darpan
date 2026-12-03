/** `next` when it differs from `prev` element by element, else `prev`, so a signal holding it stays quiet. */
export function stableArray<T>(prev: readonly T[], next: T[]): readonly T[] {
  return prev.length === next.length && next.every((x, i) => x === prev[i]) ? prev : next;
}
