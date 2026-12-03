import type { Contribution } from "./contribution";

/** Cross-tab columns: the status classes, then 401 and 403 broken out (they also count in 4xx). */
export const AUTH_COLUMNS = ["2xx", "3xx", "4xx", "5xx", "failed", "401", "403"] as const;
export type AuthColumn = (typeof AUTH_COLUMNS)[number];

/** Rows of the grid: authn first. */
export const AUTH_ROWS = ["authn", "unauthn"] as const;

/** Which grid columns one row adds to (none for pending or 1xx rows). */
export function authColumnsOf(c: Pick<Contribution, "cls" | "code">): number[] {
  const cols: number[] = [];
  if (c.cls <= 4) cols.push(c.cls);
  if (c.code === "401") cols.push(5);
  if (c.code === "403") cols.push(6);
  return cols;
}

export type AuthStats = {
  /** Requests per auth state this session, in AUTH_ROWS order. */
  totals: readonly number[];
  /** `cells[row][column]` in AUTH_ROWS / AUTH_COLUMNS order. */
  cells: readonly (readonly number[])[];
};

export const emptyAuthGrid = (): number[][] =>
  AUTH_ROWS.map(() => new Array<number>(AUTH_COLUMNS.length).fill(0));
