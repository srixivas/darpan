import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { ResourceType, Scope } from "../../../shared/filter/scope";
import { send, synced } from "../../state/bg-client";
import { intercept } from "../../state/intercept-state";
import { METHODS, SCOPE_TYPE_CHIPS, validateForm, type ScopeForm } from "./scope-form";
import { EMPTY_SYNC, markSent, pendingScope, syncForm, widenScopeSync } from "./scope-sync";

const SEND_DELAY_MS = 300;
const sync = signal(EMPTY_SYNC);

const toggle = <T,>(list: T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

export function ScopeEditor() {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const includeRef = useRef<HTMLTextAreaElement>(null);
  const bgScope = intercept.value.state.scope;
  // Seed after the first snapshot, follow the background while untouched, reset when offline.
  useEffect(() => {
    const next = syncForm(sync.value, bgScope, synced.value);
    if (next !== sync.value) sync.value = next;
  }, [bgScope, synced.value]);
  const f = sync.value.form;
  const edit = (patch: Partial<ScopeForm>) => {
    if (f) sync.value = { ...sync.value, form: { ...f, ...patch } };
  };

  useEffect(() => {
    const scope = pendingScope(sync.value);
    if (!scope) return;
    const t = setTimeout(() => {
      sync.value = markSent(sync.value, scope);
      send({ type: "intercept.scope", scope });
    }, SEND_DELAY_MS);
    return () => clearTimeout(t);
  }, [sync.value.form, sync.value.seen]);

  if (!f) return <div class="scope">Scope: connecting…</div>;
  const error = validateForm(f);

  const openAndFocusInclude = () => {
    if (detailsRef.current) detailsRef.current.open = true;
    queueMicrotask(() => includeRef.current?.focus());
  };

  const widenToAllHosts = () => {
    const next: Scope = { ...bgScope, include: [] };
    sync.value = widenScopeSync(sync.value, next);
    send({ type: "intercept.scope", scope: next });
  };

  return (
    <>
      {bgScope.include.length > 0 && (
        <div class="scope-banner" data-testid="scope-banner">
          <div class="scope-banner-chips">
            {bgScope.include.map((rule, i) => (
              <button
                key={`${i}:${rule.pattern}`}
                type="button"
                class="chip scope-chip"
                data-testid="scope-include-chip"
                title="Click to edit scope rules"
                onClick={openAndFocusInclude}
              >
                {rule.pattern}
              </button>
            ))}
          </div>
          <span class="scope-banner-note" data-testid="scope-banner-note">
            Scope is limited to this site. Widen to all hosts? (Subdomains are out of scope unless
            added.)
          </span>
          <button
            type="button"
            class="secondary"
            data-testid="scope-widen"
            onClick={widenToAllHosts}
          >
            Widen to all hosts
          </button>
        </div>
      )}
      <details ref={detailsRef} class="scope" data-testid="scope-editor">
        <summary>Scope</summary>
        <div class="scope-grid">
          {(["include", "exclude"] as const).map((k) => (
            <label key={k}>
              {k === "include"
                ? "Include (one per line, empty = all; subdomains are out of scope unless added)"
                : "Exclude"}
              <textarea
                ref={(el) => {
                  if (k === "include") includeRef.current = el;
                }}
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
          {SCOPE_TYPE_CHIPS.map((t: ResourceType) => (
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
    </>
  );
}
