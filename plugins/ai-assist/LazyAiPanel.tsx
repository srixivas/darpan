import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { UiPluginTabContext } from "../../src/extensions/ui";
import { recordUiPluginError } from "../../src/ui/plugins";
import { PLUGIN_ID, aiTabOpened } from "./runtime";

type Panel = ComponentType<{ ctx: UiPluginTabContext }>;

/** Loads the panel code only when the AI tab is first opened; the app shell's boundary wraps it. */
export function LazyAiPanel({ ctx }: { ctx: UiPluginTabContext }) {
  const [panel, setPanel] = useState<{ Panel: Panel } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    aiTabOpened.value = true;
    let live = true;
    import("./AiAssistPanel").then(
      (m) => live && setPanel({ Panel: m.AiAssistPanel }),
      (err: unknown) => {
        recordUiPluginError(PLUGIN_ID, err);
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  if (failed) return <p class="placeholder">AI assist could not be loaded.</p>;
  if (!panel) return <p class="placeholder">Loading…</p>;
  return <panel.Panel ctx={ctx} />;
}
