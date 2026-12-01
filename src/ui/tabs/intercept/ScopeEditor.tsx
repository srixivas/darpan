import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { ResourceType } from "../../../shared/filter/scope";
import { send } from "../../state/bg-client";
import { intercept } from "../../state/intercept-state";
import {
  METHODS,
  RESOURCE_TYPES,
  buildScope,
  scopeToForm,
  validateForm,
  type ScopeForm,
} from "./scope-form";

const SEND_DELAY_MS = 300;
const form = signal<ScopeForm | null>(null);

const toggle = <T,>(list: T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

export function ScopeEditor() {
  const scope = intercept.value.state.scope;
  // Seed from the background once; after that the form is the source of truth.
  if (form.value === null) form.value = scopeToForm(scope);
  const f = form.value;
  const error = validateForm(f);
  const edit = (patch: Partial<ScopeForm>) => (form.value = { ...f, ...patch });

  useEffect(() => {
    if (error !== null) return;
    const next = buildScope(f);
    if (JSON.stringify(next) === JSON.stringify(scope)) return;
    const t = setTimeout(() => send({ type: "intercept.scope", scope: next }), SEND_DELAY_MS);
    return () => clearTimeout(t);
  }, [f, error]);

  return (
    <details class="scope" data-testid="scope-editor">
      <summary>Scope</summary>
      <div class="scope-grid">
        {(["include", "exclude"] as const).map((k) => (
          <label key={k}>
            {k === "include" ? "Include (one per line, empty = all)" : "Exclude"}
            <textarea
              rows={3}
              data-testid={`scope-${k}`}
              value={f[`${k}Text`]}
              onInput={(e) => edit({ [`${k}Text`]: e.currentTarget.value })}
            />
            <span>
              <input
                type="checkbox"
                data-testid={`scope-${k}-regex`}
                checked={f[`${k}Regex`]}
                onChange={(e) => edit({ [`${k}Regex`]: e.currentTarget.checked })}
              />{" "}
              regex
            </span>
          </label>
        ))}
      </div>
      <div class="chips" data-testid="scope-methods">
        {METHODS.map((m) => (
          <label key={m} class="chip">
            <input
              type="checkbox"
              data-testid={`scope-method-${m}`}
              checked={f.methods.includes(m)}
              onChange={() => edit({ methods: toggle(f.methods, m) })}
            />
            {m}
          </label>
        ))}
      </div>
      <div class="chips" data-testid="scope-types">
        {RESOURCE_TYPES.map((t: ResourceType) => (
          <label key={t} class="chip">
            <input
              type="checkbox"
              data-testid={`scope-type-${t}`}
              checked={f.resourceTypes.includes(t)}
              onChange={() => edit({ resourceTypes: toggle(f.resourceTypes, t) })}
            />
            {t}
          </label>
        ))}
      </div>
      <label>
        <input
          type="checkbox"
          data-testid="scope-skip-noise"
          checked={f.skipNoise}
          onChange={(e) => edit({ skipNoise: e.currentTarget.checked })}
        />{" "}
        skip noise (images, fonts, stylesheets, media, extension/data/blob URLs)
      </label>
      {error && (
        <p class="scope-error" data-testid="scope-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
