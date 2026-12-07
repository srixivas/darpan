import { computed, signal } from "@preact/signals";
import type {
  ActionCtx,
  DarpanUiPlugin,
  PluginActionDef,
  UiPluginTab,
} from "../../src/extensions/ui";
import { AiAssistPanel } from "./AiAssistPanel";
import { PLUGIN_ID, assistState, ensureAssist, guard } from "./runtime";

export const AI_ASSIST_TAB_ID = PLUGIN_ID;

const AI_TAB: UiPluginTab = {
  id: AI_ASSIST_TAB_ID,
  label: "AI",
  render: (ctx) => <AiAssistPanel ctx={ctx} />,
};

let probed = false;

/** Set once "Ask AI" opens the tab in this page. */
const tabOpened = signal(false);

/**
 * The AI tab only shows once the plugin is on or "Ask AI" opened it, so a user who never turns it
 * on sees no extra header tab. Read during render, so the header updates when either changes.
 */
const visibleTabs = computed<readonly UiPluginTab[]>(() =>
  tabOpened.value || assistState.value?.settings.value.enabled === true ? [AI_TAB] : [],
);

/**
 * Adds the entry to the AI selection and opens the AI tab. Nothing is sent: the user still has to
 * preview and click Send there, and nothing at all happens over the network while the plugin is off.
 */
async function ask(ctx: ActionCtx): Promise<void> {
  if (ctx.surface !== "history-detail" && ctx.surface !== "history-row") return;
  const id = ctx.surface === "history-detail" ? ctx.entry.id : ctx.summary.id;
  tabOpened.value = true;
  ctx.openTab(AI_ASSIST_TAB_ID);
  const assist = await ensureAssist();
  assist.addToSelection(id);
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
  get tabs() {
    // The header reads this on its first render: load the saved on/off state then (settings only,
    // no token or network while off) so a plugin left on shows its tab after a reload.
    if (!probed) {
      probed = true;
      guard(ensureAssist());
    }
    return visibleTabs.value;
  },
  actions: [askAction],
};
