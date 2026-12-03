import { useEffect, useState } from "preact/hooks";
import { maskSecret } from "../../../shared/credentials";
import { BUILT_IN_PRESETS } from "../../../shared/filter/presets";
import {
  addPreset,
  loadPresets,
  presetError,
  removePreset,
  userPresets,
} from "../../state/filter-presets";
import { FilterInput } from "./FilterInput";
import { credentialValueFilter, filterErrors, filterInput } from "../../state/history-filter";

export function FilterBar() {
  const [name, setName] = useState("");
  useEffect(() => void loadPresets(), []);
  const errors = filterErrors.value;
  const first = errors[0];
  const query = filterInput.value;
  const custom = userPresets.value;
  const selected = custom.find((p) => p.query === query);
  const credFilter = credentialValueFilter.value;

  return (
    <div class="filter-bar" role="search">
      <div class="filter-row">
        <FilterInput invalidId={first ? "filter-error" : undefined} />
        <select
          data-testid="filter-presets"
          aria-label="Filter presets"
          value=""
          onChange={(e) => {
            const p = [...BUILT_IN_PRESETS, ...custom].find(
              (x) => x.name === e.currentTarget.value,
            );
            if (p) filterInput.value = p.query;
            e.currentTarget.value = "";
          }}
        >
          <option value="">Presets</option>
          {BUILT_IN_PRESETS.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
          {custom.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <form
          class="filter-save"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim() === "" || first) return;
            void addPreset(name, query).then((ok) => ok && setName(""));
          }}
        >
          <input
            type="text"
            data-testid="preset-name"
            aria-label="Preset name"
            placeholder="Preset name"
            maxLength={40}
            value={name}
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <button type="submit" data-testid="preset-save" disabled={name.trim() === "" || !!first}>
            Save
          </button>
        </form>
        {selected && (
          <button
            type="button"
            data-testid="preset-delete"
            onClick={() => void removePreset(selected.name)}
          >
            Delete "{selected.name}"
          </button>
        )}
        {credFilter !== null && (
          <span
            class="credential-filter-chip"
            data-testid="credential-filter-chip"
            title="Matches URLs and inspected entries"
          >
            <span>Secret: {maskSecret(credFilter)}</span>
            <button
              type="button"
              aria-label="Clear credential filter"
              data-testid="credential-filter-clear"
              onClick={() => (credentialValueFilter.value = null)}
            >
              ×
            </button>
          </span>
        )}
      </div>
      {presetError.value && (
        <div class="filter-error" role="alert" data-testid="preset-error">
          {presetError.value}
        </div>
      )}
      {first && (
        <div id="filter-error" class="filter-error" role="alert" data-testid="filter-error">
          {`Position ${first.start + 1}: ${first.message}`}
          {errors.length > 1 ? ` (+${errors.length - 1} more)` : ""}. Showing the last valid filter.
        </div>
      )}
    </div>
  );
}
