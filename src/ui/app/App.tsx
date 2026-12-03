import { useEffect } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { trackActiveTab } from "../state/active-tab";
import { startClient } from "../state/bg-client";
import { startDraftSync } from "../state/draft-sync";
import { pickLayout } from "../state/layout";
import { initRepeaterStore } from "../state/repeater-store";
import { useWidth } from "../state/use-width";
import { Popup } from "../popup/Popup";
import { ResponsibleUseGate } from "../components/ResponsibleUseGate";
import { AppShell } from "./AppShell";

export function App({ surface = "dashboard" }: { surface?: Surface }) {
  useEffect(() => startClient(surface), [surface]);
  useEffect(() => startDraftSync(), []);
  useEffect(() => trackActiveTab(), []);
  useEffect(() => {
    if (surface === "popup") return;
    let active = true;
    let stop: () => void = () => undefined;
    void initRepeaterStore().then((cleanup) => {
      if (active) stop = cleanup;
      else cleanup();
    });
    return () => {
      active = false;
      stop();
    };
  }, [surface]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const layout = pickLayout(surface, width);

  return (
    <div ref={ref} class={`app layout-${layout}`} data-testid={`layout-${layout}`}>
      {layout === "compact" ? <Popup /> : <AppShell surface={surface} layout={layout} />}
      <ResponsibleUseGate />
    </div>
  );
}
