import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { PORT_NAME, type BgToUi, type UiToBg } from "../../shared/messages";

const TABS = ["Dashboard", "History", "Intercept", "Repeater", "Settings"] as const;
type Tab = (typeof TABS)[number];

const activeTab = signal<Tab>("Dashboard");
const status = signal("connecting…");

function connect(): () => void {
  const port = chrome.runtime.connect({ name: PORT_NAME });
  port.onMessage.addListener((msg: BgToUi) => {
    if (msg.type === "pong") status.value = `connected v${msg.version}`;
  });
  port.onDisconnect.addListener(() => {
    status.value = "disconnected";
  });
  const ping: UiToBg = { type: "ping" };
  port.postMessage(ping);
  return () => port.disconnect();
}

export function App() {
  useEffect(connect, []);

  return (
    <div class="app">
      <header class="app-header">
        <h1>Darpan</h1>
        <nav class="tabs">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              class={tab === activeTab.value ? "tab active" : "tab"}
              data-testid={`tab-${tab.toLowerCase()}`}
              onClick={() => (activeTab.value = tab)}
            >
              {tab}
            </button>
          ))}
        </nav>
        <span class="status" data-testid="bg-status">
          {status.value}
        </span>
      </header>
      <main class="panel">{activeTab.value} — coming soon</main>
    </div>
  );
}
