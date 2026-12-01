import { ICON_ACTIONS, type IconAction } from "../../../shared/dto";
import { setIconAction, uiSettings } from "../../state/bg-client";
import { online } from "../../state/bg-client";
import { signal } from "@preact/signals";
import { ShortcutList } from "../intercept/ShortcutSheet";
import { iconActionNote } from "./icon-action-note";

const LABELS: Record<IconAction, string> = {
  popup: "Popup",
  sidepanel: "Side panel",
  dashboard: "Dashboard",
};

/** What the user last picked here; the effective mode comes back from the background. */
const requested = signal<IconAction | null>(null);

export function SettingsTab() {
  const effective = uiSettings.value.iconAction;
  const note = iconActionNote(requested.value, effective);
  return (
    <div class="settings" data-testid="settings">
      <section>
        <h2>Toolbar icon click</h2>
        <fieldset class="radio-group">
          <legend>Opens</legend>
          {ICON_ACTIONS.map((mode) => (
            <label key={mode}>
              <input
                type="radio"
                name="icon-action"
                data-testid={`setting-icon-action-${mode}`}
                checked={effective === mode}
                disabled={!online.value}
                onChange={() => {
                  requested.value = mode;
                  setIconAction(mode);
                }}
              />{" "}
              {LABELS[mode]}
            </label>
          ))}
        </fieldset>
        <p data-testid="setting-icon-action-effective">Current: {LABELS[effective]}</p>
        {note && (
          <p class="note warn" data-testid="setting-icon-action-note">
            {note}
          </p>
        )}
      </section>
      <section>
        <h2>Keyboard shortcuts</h2>
        <ShortcutList />
      </section>
      <section>
        <h2>Theme</h2>
        <select disabled aria-label="Theme" data-testid="setting-theme">
          <option>Default (more themes coming)</option>
        </select>
      </section>
      <section>
        <h2>About</h2>
        <p data-testid="about-version">Darpan v{chrome.runtime.getManifest().version}</p>
        <p>
          Darpan works through Chrome&apos;s own network stack: requests are sent by the browser
          itself, so its TLS fingerprint, cookies and connections are untouched.
        </p>
      </section>
    </div>
  );
}
