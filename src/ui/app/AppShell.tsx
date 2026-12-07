import { UI_PLUGINS } from "@darpan-extensions-ui";
import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { parseDashboardHash } from "../../shared/dashboard-route";
import type { Surface } from "../../shared/dto";
import { isOverlayBlocked, mac } from "../actions";
import { AttachBar } from "../components/AttachBar";
import { CommandPalette } from "../components/CommandPalette";
import { CurrentTab } from "../components/CurrentTab";
import { HeaderActions } from "../components/HeaderActions";
import { ResumeInterceptBanner } from "../components/ResumeInterceptBanner";
import { ShortcutSheet } from "../components/ShortcutSheet";
import { PluginBoundary, readPluginTabs, recordUiPluginError } from "../plugins";
import {
  connection,
  fetchEntry,
  history as historyStore,
  loadedEntry,
  online,
  send,
  session,
  synced,
} from "../state/bg-client";
import { historySummaries } from "../state/history-store";
import { watchEntryFocus } from "../state/focus-entry";
import { watchRepeaterFocus } from "../state/focus-repeater";
import { drawerRequested, selectedHistoryId } from "../state/history-select";
import { queueCount } from "../state/queue-view";
import type { Layout } from "../state/layout";
import {
  NARROW_TABS,
  WIDE_TABS,
  activePluginTab,
  dashboardPicked,
  openPluginTab,
  openSection,
  pickSection,
  section,
  type Section,
} from "../state/nav";
import {
  decideGlobalOverlayKey,
  isEditableTarget,
  paletteOpen,
  sheetOpen,
  toggleCommandPalette,
  toggleShortcutSheet,
} from "../state/overlay-state";
import { sendEntryToRepeater } from "../state/send-entry";
import { DashboardTab } from "../tabs/dashboard/DashboardTab";
import { HistoryTab } from "../tabs/history/HistoryTab";
import { InterceptTab } from "../tabs/intercept/InterceptTab";
import { RepeaterTab } from "../tabs/repeater/RepeaterTab";
import { SettingsTab } from "../tabs/settings/SettingsTab";
import { PluginTabView, moveTab, pluginKey, tabId } from "./tab-nav";

type Tab = Section;

const pendingRepeaterHandoff = signal<{ entryId: number; nonce: string } | null>(null);

async function isDashboardAttachedToIncognito(): Promise<boolean> {
  const s = session.value;
  const tabIdNum =
    s.kind === "attached" || s.kind === "attaching"
      ? s.tabId
      : s.kind === "error"
        ? s.tabId
        : undefined;
  if (tabIdNum === undefined) return false;
  if (typeof chrome === "undefined" || typeof chrome.tabs?.get !== "function") return true;
  try {
    const tab = await chrome.tabs.get(tabIdNum);
    return tab?.incognito !== false;
  } catch {
    return true;
  }
}

export function AppShell({ surface, layout }: { surface: Surface; layout: Layout }) {
  const narrow = layout === "narrow";
  const requestedHandoff = useRef<{
    nonce: string;
    entryId: number;
    baseline: typeof loadedEntry.value;
  } | null>(null);

  // The popup asks the side panel to show an entry; the dashboard leaves the request alone.
  useEffect(() => {
    if (surface !== "sidepanel") return;
    return watchEntryFocus((id) => {
      section.value = "History";
      selectedHistoryId.value = id;
      drawerRequested.value = true;
    });
  }, [surface]);
  // The dashboard is routed in place through its URL hash (see openDashboard): no reload, and
  // only this one tab can receive the handoff.
  useEffect(() => {
    if (surface !== "dashboard") return;
    const apply = (): void => {
      const route = parseDashboardHash(location.hash);
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      const next = WIDE_TABS.find((t) => t === route.section);
      if (next) pickSection(next);
      const incognito = typeof chrome !== "undefined" && chrome.extension?.inIncognitoContext;
      if (route.entryId !== undefined && route.nonce && !incognito) {
        pendingRepeaterHandoff.value = { entryId: route.entryId, nonce: route.nonce };
      }
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [surface]);
  useEffect(
    () =>
      watchRepeaterFocus(surface, (req) => {
        pendingRepeaterHandoff.value = req;
      }),
    [surface],
  );
  const handoff = pendingRepeaterHandoff.value;
  useEffect(() => {
    if (!handoff) {
      requestedHandoff.current = null;
      return;
    }
    if (!online.value || !synced.value) return;
    let active = true;
    const requestEntry = () => {
      if (!active) return;
      requestedHandoff.current = {
        nonce: handoff.nonce,
        entryId: handoff.entryId,
        baseline: loadedEntry.peek(),
      };
      send({ type: "getEntry", id: handoff.entryId });
    };
    if (surface === "dashboard") {
      void isDashboardAttachedToIncognito().then((incognito) => {
        if (!active) return;
        if (incognito) {
          requestedHandoff.current = null;
          pendingRepeaterHandoff.value = null;
          return;
        }
        requestEntry();
      });
    } else {
      requestEntry();
    }
    return () => {
      active = false;
    };
  }, [surface, handoff, online.value, synced.value]);
  const loaded = loadedEntry.value;
  useEffect(() => {
    if (!handoff || !loaded || loaded.id !== handoff.entryId) return;
    const req = requestedHandoff.current;
    if (!req || req.nonce !== handoff.nonce || req.entryId !== handoff.entryId) return;
    if (loaded === req.baseline) return;
    requestedHandoff.current = null;
    pendingRepeaterHandoff.value = null;
    if (loaded.entry) sendEntryToRepeater(loaded.entry, handoff.nonce);
  }, [handoff, loaded]);
  // Global Command Palette (Mod+K) and Keyboard Shortcuts (?) across every tab.
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent): void => {
      const action = decideGlobalOverlayKey(
        e,
        {
          inEditable: isEditableTarget(e.target),
          blocked: isOverlayBlocked(document),
          sheetOpen: sheetOpen.value,
          paletteOpen: paletteOpen.value,
        },
        mac,
      );
      if (action === "palette") {
        e.preventDefault();
        toggleCommandPalette();
      } else if (action === "help") {
        e.preventDefault();
        toggleShortcutSheet();
      }
    };
    document.addEventListener("keydown", onGlobalKeyDown);
    return () => document.removeEventListener("keydown", onGlobalKeyDown);
  }, []);

  const tabs: readonly Tab[] = narrow ? NARROW_TABS : WIDE_TABS;
  const pluginTabs = readPluginTabs(UI_PLUGINS, recordUiPluginError);
  const selectedPlugin = pluginTabs.find((p) => p.tab.id === activePluginTab.value) ?? null;
  const selectedPluginTab = selectedPlugin?.tab ?? null;
  // Narrow lands on History until the user opens the Dashboard tab.
  const wanted =
    narrow && section.value === "Dashboard" && !dashboardPicked.value ? "History" : section.value;
  const active: Tab = tabs.includes(wanted) ? wanted : "History";

  return (
    <>
      <header class="app-header">
        <h1>Darpan</h1>
        <span class="surface-name" data-testid="surface-name">
          {surface}
        </span>
        <nav
          class="tabs"
          role="tablist"
          aria-label="Sections"
          onKeyDown={moveTab(
            tabs,
            pluginTabs,
            selectedPluginTab ? pluginKey(selectedPluginTab.id) : active,
          )}
        >
          {tabs.map((tab) => (
            <button
              key={tab}
              id={tabId(tab)}
              type="button"
              role="tab"
              aria-selected={!selectedPluginTab && tab === active}
              aria-controls="panel"
              tabIndex={!selectedPluginTab && tab === active ? 0 : -1}
              class={!selectedPluginTab && tab === active ? "tab active" : "tab"}
              data-testid={tabId(tab)}
              onClick={() => pickSection(tab)}
            >
              {tab}
              {tab === "Intercept" && queueCount.value > 0 && (
                <span class="count-badge" data-testid="intercept-count">
                  {queueCount.value}
                </span>
              )}
            </button>
          ))}
          {pluginTabs.map(({ tab }) => (
            <button
              key={`plugin-${tab.id}`}
              id={`tab-plugin-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selectedPluginTab?.id === tab.id}
              aria-controls="panel"
              tabIndex={selectedPluginTab?.id === tab.id ? 0 : -1}
              class={selectedPluginTab?.id === tab.id ? "tab active" : "tab"}
              data-testid={`tab-plugin-${tab.id}`}
              onClick={() => openPluginTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <HeaderActions surface={surface} />
        <span class="status" data-testid="bg-status" title={connection.value}>
          {connection.value}
        </span>
      </header>
      {narrow && surface !== "dashboard" ? <CurrentTab /> : <AttachBar />}
      <ResumeInterceptBanner />
      <main class="panel">
        <div
          id="panel"
          class="panel-body"
          role="tabpanel"
          aria-labelledby={selectedPluginTab ? `tab-plugin-${selectedPluginTab.id}` : tabId(active)}
        >
          {selectedPlugin ? (
            <PluginBoundary key={selectedPlugin.tab.id} pluginId={selectedPlugin.pluginId}>
              <PluginTabView
                entry={selectedPlugin}
                ctx={{
                  entries: historySummaries(historyStore.value),
                  fetchEntry,
                  selectHistoryEntry: (id) => {
                    openSection("History");
                    selectedHistoryId.value = id;
                    drawerRequested.value = true;
                  },
                }}
              />
            </PluginBoundary>
          ) : active === "Dashboard" ? (
            <DashboardTab />
          ) : active === "History" ? (
            <HistoryTab narrow={narrow} />
          ) : active === "Intercept" ? (
            <InterceptTab />
          ) : active === "Repeater" ? (
            <RepeaterTab narrow={narrow} />
          ) : active === "Settings" ? (
            <SettingsTab />
          ) : (
            <p class="placeholder">{active} — coming soon</p>
          )}
        </div>
      </main>
      <ShortcutSheet activeSection={active} />
      <CommandPalette activeSection={active} hostSurface={surface} />
    </>
  );
}
