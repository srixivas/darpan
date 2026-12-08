import type {
  ActionCtx,
  DarpanUiPlugin,
  PluginActionDef,
  UiPluginTab,
} from "../../src/extensions/ui";
import { LazyAiPanel } from "./LazyAiPanel";
import { PLUGIN_ID, ensureAssist, guard } from "./runtime";

export const AI_ASSIST_TAB_ID = PLUGIN_ID;

const AI_TAB: UiPluginTab = {
  id: AI_ASSIST_TAB_ID,
  label: "AI",
  render: (ctx) => <LazyAiPanel ctx={ctx} />,
};

/**
 * Adds the entry to the AI selection and opens the AI tab. Nothing is sent: the user still has to
 * preview and click Send there, and nothing at all happens over the network while the plugin is off.
 */
async function ask(ctx: ActionCtx): Promise<void> {
  if (ctx.surface !== "history-detail" && ctx.surface !== "history-row") return;
  const id = ctx.surface === "history-detail" ? ctx.entry.id : ctx.summary.id;
  ctx.openTab(AI_ASSIST_TAB_ID);
  guard(ensureAssist().then((assist) => assist.addToSelection(id)));
}

// One entry point next to "Copy for LLM"; the prompt presets are quick buttons in the AI tab.
const askAction: PluginActionDef = {
  id: "ai-assist.ask",
  label: "Ask AI",
  description: "Add this request to the AI tab (nothing is sent until you click Send there)",
  icon: "✦",
  group: "Copy",
  priority: 21,
  surfaces: ["history-detail", "history-row"],
  testId: "ai-ask-button",
  run: ask,
};

export const aiAssistPlugin: DarpanUiPlugin = {
  id: PLUGIN_ID,
  name: "AI assist",
  // Always listed: while off the panel is only an enable screen. Settings are read when the panel
  // opens, so a user who never opens it triggers no storage reads, permission calls or network.
  tabs: [AI_TAB],
  actions: [askAction],
};
