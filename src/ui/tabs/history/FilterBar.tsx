import { useEffect, useState } from "preact/hooks";
import { BUILT_IN_PRESETS } from "../../../shared/filter/presets";
import { FIELD_KEYS } from "../../../shared/filter/query-lex";
import { addPreset, loadPresets, removePreset, userPresets } from "../../state/filter-presets";
import { filterErrors, filterInput, knownHosts } from "../../state/history-filter";

const HINT = 'host:*.example.com method:POST -status:304 mime:json re:regex "quoted text"';
const REGEX_NOTE = "re:pattern tests the first 256 characters of the URL; other terms see all of it.";

export function FilterBar() {
  const [name, setName] = useState("");
  useEffect(() => void loadPresets(), []);
  const errors = filterErrors.value;
  const first = errors[0];
  const query = filterInput.value;
  const custom = userPresets.value;
  const selected = custom.find((p) => p.query === query);

  return (
    <div class="filter-bar" role="search">
      <div class="filter-row">
        <input
          type="text"
          class="filter-input"
          data-testid="filter-input"
          aria-label="Filter history"
          aria-invalid={first ? "true" : "false"}
          aria-describedby={first ? "filter-error" : undefined}
          placeholder={HINT}
          title={REGEX_NOTE}
          spellcheck={false}
          autocomplete="off"
          list="filter-suggestions"
          value={query}
          onInput={(e) => (filterInput.value = e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query !== "") {
              e.preventDefault();
              filterInput.value = "";
            }
          }}
        />
        <datalist id="filter-suggestions">
          {FIELD_KEYS.map((k) => (
            <option key={k} value={`${k}:`} />
          ))}
          {knownHosts.value.map((h) => (
            <option key={h} value={`host:${h}`} />
          ))}
        </datalist>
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
            void addPreset(name, query).then(() => setName(""));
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
      </div>
      {first && (
        <div id="filter-error" class="filter-error" role="alert" data-testid="filter-error">
          {`Position ${first.start + 1}: ${first.message}`}
          {errors.length > 1 ? ` (+${errors.length - 1} more)` : ""}. Showing the last valid filter.
        </div>
      )}
    </div>
  );
}
