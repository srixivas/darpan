import { signal } from "@preact/signals";
import { ICON_ACTIONS, type IconAction } from "../../../shared/dto";
import { online, setIconAction, uiSettings } from "../../state/bg-client";
import { ShortcutList } from "../intercept/ShortcutSheet";
import { CredentialRulesSection } from "./CredentialRulesSection";
import { ThemePicker } from "./ThemePicker";
import { ICON_ACTION_LABELS as LABELS, iconActionNote } from "./icon-action-note";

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
        <ThemePicker />
      </section>
      <section>
        <h2>Credentials detection</h2>
        <CredentialRulesSection />
      </section>
      <section data-testid="initiator-help">
        <h2>Request initiator &amp; source attribution</h2>
        <p>
          <strong>Browser-provided:</strong> <code>initiator.type</code>, synchronous script stack
          frames (<code>url:line:col</code>), parser HTML location, and <code>hasUserGesture</code>{" "}
          (shown as &ldquo;Browser reported a user gesture&rdquo;).
        </p>
        <p>
          <strong>Unavailable in default mode:</strong> async parent stacks (<code>setTimeout</code>
          , <code>Promise.then</code>, <code>await</code>), source-mapped original source locations
          (bundle coordinates are shown), and JS response-consumer callbacks (Darpan does not enable{" "}
          <code>Runtime</code> or <code>Debugger</code>).
        </p>
      </section>
      <section>
        <h2>About</h2>
        <div class="about-brand">
          <img
            class="about-medallion"
            src={chrome.runtime.getURL("darpan-medallion.png")}
            alt=""
            aria-hidden="true"
            data-testid="about-medallion"
          />
          <div>
            <p data-testid="about-version">Darpan v{chrome.runtime.getManifest().version}</p>
            <p>
              Darpan works through Chrome&apos;s own network stack: requests are sent by the browser
              itself, so its TLS fingerprint, cookies and connections are untouched.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
