import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { Surface } from "../../shared/dto";
import { AttachBar } from "../components/AttachBar";
import { connection, startClient } from "../state/bg-client";
import { HistoryTab } from "../tabs/history/HistoryTab";
import { InterceptTab } from "../tabs/intercept/InterceptTab";
import { intercept } from "../state/intercept-state";

const TABS = ["Dashboard", "History", "Intercept", "Repeater", "Settings"] as const;
type Tab = (typeof TABS)[number];

const activeTab = signal<Tab>("Dashboard");
const tabId = (t: Tab) => `tab-${t.toLowerCase()}`;

function moveTab(e: KeyboardEvent): void {
  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (step === 0) return;
  const next = TABS[(TABS.indexOf(activeTab.value) + step + TABS.length) % TABS.length] as Tab;
  activeTab.value = next;
  document.getElementById(tabId(next))?.focus();
}

export function App({ surface = "dashboard" }: { surface?: Surface }) {
  useEffect(() => startClient(surface), [surface]);
  const active = activeTab.value;

  return (
    <div class="app">
      <header class="app-header">
        <h1>Darpan</h1>
        <span class="surface-name" data-testid="surface-name">
          {surface}
        </span>
        <nav class="tabs" role="tablist" aria-label="Sections" onKeyDown={moveTab}>
          {TABS.map((tab) => (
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
              onClick={() => (activeTab.value = tab)}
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
        <span class="status" data-testid="bg-status">
          {connection.value}
        </span>
      </header>
      <AttachBar />
      <main class="panel">
        <div id="panel" class="panel-body" role="tabpanel" aria-labelledby={tabId(active)}>
          {active === "History" ? (
            <HistoryTab />
          ) : active === "Intercept" ? (
            <InterceptTab />
          ) : (
            <p class="placeholder">{active} — coming soon</p>
          )}
        </div>
      </main>
    </div>
  );
}
