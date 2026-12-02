import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { AttachBar } from "../components/AttachBar";
import { CurrentTab } from "../components/CurrentTab";
import { HeaderActions } from "../components/HeaderActions";
import { connection } from "../state/bg-client";
import { watchEntryFocus } from "../state/focus-entry";
import { drawerRequested, selectedHistoryId } from "../state/history-select";
import { intercept } from "../state/intercept-state";
import type { Layout } from "../state/layout";
import { HistoryTab } from "../tabs/history/HistoryTab";
import { InterceptTab } from "../tabs/intercept/InterceptTab";
import { SettingsTab } from "../tabs/settings/SettingsTab";

const WIDE_TABS = ["Dashboard", "History", "Intercept", "Repeater", "Settings"] as const;
const NARROW_TABS = ["History", "Intercept", "Settings"] as const;
type Tab = (typeof WIDE_TABS)[number];

const section = signal<Tab>("Dashboard");
const tabId = (t: Tab) => `tab-${t.toLowerCase()}`;

function moveTab(tabs: readonly Tab[], current: Tab) {
  return (e: KeyboardEvent): void => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    const next = tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length] as Tab;
    section.value = next;
    document.getElementById(tabId(next))?.focus();
  };
}

export function AppShell({ surface, layout }: { surface: Surface; layout: Layout }) {
  const narrow = layout === "narrow";
  // The popup asks the side panel to show an entry; the dashboard leaves the request alone.
  useEffect(() => {
    if (surface !== "sidepanel") return;
    return watchEntryFocus((id) => {
      section.value = "History";
      selectedHistoryId.value = id;
      drawerRequested.value = true;
    });
  }, [surface]);
  const tabs: readonly Tab[] = narrow ? NARROW_TABS : WIDE_TABS;
  // Narrow has no Dashboard/Repeater tab; History is its landing view.
  const active: Tab = tabs.includes(section.value) ? section.value : "History";

  return (
    <>
      <header class="app-header">
        <h1>Darpan</h1>
        <span class="surface-name" data-testid="surface-name">
          {surface}
        </span>
        <nav class="tabs" role="tablist" aria-label="Sections" onKeyDown={moveTab(tabs, active)}>
          {tabs.map((tab) => (
            <button
              key={tab}
              id={tabId(tab)}
              type="button"
              role="tab"
              aria-selected={tab === active}
              aria-controls="panel"
              tabIndex={tab === active ? 0 : -1}
              class={tab === active ? "tab active" : "tab"}
              data-testid={tabId(tab)}
              onClick={() => (section.value = tab)}
            >
              {tab}
              {tab === "Intercept" && intercept.value.queue.length > 0 && (
                <span class="count-badge" data-testid="intercept-count">
                  {intercept.value.queue.length}
                </span>
              )}
            </button>
          ))}
        </nav>
        <HeaderActions surface={surface} />
        <span class="status" data-testid="bg-status" title={connection.value}>
          {connection.value}
        </span>
      </header>
      {narrow && surface !== "dashboard" ? <CurrentTab /> : <AttachBar />}
      <main class="panel">
        <div id="panel" class="panel-body" role="tabpanel" aria-labelledby={tabId(active)}>
          {active === "History" ? (
            <HistoryTab narrow={narrow} />
          ) : active === "Intercept" ? (
            <InterceptTab />
          ) : active === "Settings" ? (
            <SettingsTab />
          ) : (
            <p class="placeholder">{active} — coming soon</p>
          )}
        </div>
      </main>
    </>
  );
}
