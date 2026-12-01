import { useEffect } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { trackActiveTab } from "../state/active-tab";
import { startClient } from "../state/bg-client";
import { pickLayout } from "../state/layout";
import { useWidth } from "../state/use-width";
import { AppShell } from "./AppShell";

export function App({ surface = "dashboard" }: { surface?: Surface }) {
  useEffect(() => startClient(surface), [surface]);
  useEffect(() => trackActiveTab(), []);
  const [ref, width] = useWidth<HTMLDivElement>();
  const layout = pickLayout(surface, width);

  return (
    <div ref={ref} class={`app layout-${layout}`} data-testid={`layout-${layout}`}>
      <AppShell surface={surface} layout={layout} />
    </div>
  );
}
