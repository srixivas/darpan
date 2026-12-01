import { useEffect } from "preact/hooks";
import { CurrentTab } from "../components/CurrentTab";
import { HeaderActions } from "../components/HeaderActions";
import { connection, online } from "../state/bg-client";
import { onShortcut } from "../tabs/intercept/intercept-keys";
import { PopupQueue } from "./PopupQueue";
import { PopupRecent } from "./PopupRecent";
import { PopupToggles } from "./PopupToggles";

/** The toolbar popup: status, toggles and the few things worth doing without opening a panel. */
export function Popup() {
  // Same shortcuts as the Intercept tab; they act on the highlighted queue item.
  useEffect(() => {
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);
  return (
    <>
      <header class="app-header">
        <h1>Darpan</h1>
        <span
          class={online.value ? "dot on" : "dot"}
          role="img"
          aria-label={connection.value}
          title={connection.value}
          data-testid="popup-connection"
        />
        <HeaderActions surface="popup" />
      </header>
      <CurrentTab />
      <main class="popup-body">
        <PopupToggles />
        <PopupQueue />
        <PopupRecent />
      </main>
    </>
  );
}
