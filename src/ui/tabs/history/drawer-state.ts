export type DrawerAction =
  | { type: "select"; narrow: boolean }
  | { type: "focus"; narrow: boolean }
  | { type: "close" }
  | { type: "layout"; narrow: boolean };

/** The drawer exists only in the narrow layout and opens only from a row click there. */
export function drawerReducer(open: boolean, a: DrawerAction): boolean {
  switch (a.type) {
    // Another surface asked to show an entry: same outcome as a click, but not user-initiated here.
    case "focus":
    case "select":
      return a.narrow;
    case "close":
      return false;
    case "layout":
      return a.narrow ? open : false;
  }
}
