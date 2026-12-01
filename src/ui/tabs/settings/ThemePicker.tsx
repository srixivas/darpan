import { PROFILES } from "../../theme/profiles";
import { setTheme, themeSetting } from "../../theme/theme-state";
import type { Profile, ThemeSetting } from "../../theme/tokens";

/** Swatches use the profile's own tokens so each card previews its profile regardless of the active one. */
function Swatches({ profile }: { profile: Profile }) {
  const t = profile.tokens;
  const colours = [t.bg, t.panel, t.accent, t["ed-keyword"], t["ed-string"], t.s5xx];
  return (
    <span class="swatches" aria-hidden="true" style={{ background: t.bg, borderColor: t.border }}>
      {colours.map((c, i) => (
        <span key={i} class="swatch" style={{ background: c }} />
      ))}
    </span>
  );
}

function Card({
  value,
  label,
  children,
}: {
  value: ThemeSetting;
  label: string;
  children?: unknown;
}) {
  const selected = themeSetting.value === value;
  return (
    <label class={`theme-card${selected ? " selected" : ""}`}>
      <input
        type="radio"
        name="theme"
        data-testid={`setting-theme-${value}`}
        checked={selected}
        onChange={() => void setTheme(value)}
      />
      {children}
      <span class="theme-name">{label}</span>
    </label>
  );
}

export function ThemePicker() {
  return (
    <fieldset class="theme-picker" data-testid="setting-theme">
      <legend>Colour profile</legend>
      <Card value="system" label="Follow system" />
      {PROFILES.map((p) => (
        <Card key={p.id} value={p.id} label={p.label}>
          <Swatches profile={p} />
        </Card>
      ))}
    </fieldset>
  );
}
