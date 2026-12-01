import { useEffect } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { trackActiveTab } from "../state/active-tab";
import { startClient } from "../state/bg-client";
import { startDraftSync } from "../state/draft-sync";
import { pickLayout } from "../state/layout";
import { useWidth } from "../state/use-width";
import { Popup } from "../popup/Popup";
import { AppShell } from "./AppShell";

export function App({ surface = "dashboard" }: { surface?: Surface }) {
  useEffect(() => startClient(surface), [surface]);
  useEffect(() => startDraftSync(), []);
  useEffect(() => trackActiveTab(), []);
  const [ref, width] = useWidth<HTMLDivElement>();
  const layout = pickLayout(surface, width);

  return (
    <div ref={ref} class={`app layout-${layout}`} data-testid={`layout-${layout}`}>
      {layout === "compact" ? <Popup /> : <AppShell surface={surface} layout={layout} />}
    </div>
  );
}
