import type { Surface } from "../../shared/dto";
import type { HeaderActionCtx } from "../actions";
import { ActionBar } from "./ActionBar";

export function HeaderActions({ surface }: { surface: Surface }) {
  const ctx: HeaderActionCtx = {
    surface: "header",
    hostSurface: surface,
  };
  return (
    <ActionBar
      surface="header"
      ctx={ctx}
      ariaLabel="Window actions"
      className="header-actions"
      mode="wide"
      compact
      filter={(a) => a.status.ok}
    />
  );
}
