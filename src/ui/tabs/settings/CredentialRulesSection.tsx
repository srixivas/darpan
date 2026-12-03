import { useState } from "preact/hooks";
import type { CredentialRules } from "../../../shared/credentials";
import {
  credentialRules,
  resetCredentialRules,
  saveCredentialRules,
} from "../../state/credential-rules";

type RuleKey = keyof CredentialRules;

const RULE_LISTS: ReadonlyArray<{ key: RuleKey; title: string; placeholder: string }> = [
  { key: "extraHeaders", title: "Extra credential headers", placeholder: "x-custom-secret" },
  { key: "excludedHeaders", title: "Excluded headers", placeholder: "x-request-id" },
  { key: "extraParams", title: "Extra credential params", placeholder: "custom_pin" },
  { key: "excludedParams", title: "Excluded params", placeholder: "page_token" },
];

function RuleListBox({
  ruleKey,
  title,
  placeholder,
  values,
  onAdd,
  onRemove,
}: {
  ruleKey: RuleKey;
  title: string;
  placeholder: string;
  values: readonly string[];
  onAdd: (key: RuleKey, raw: string) => void;
  onRemove: (key: RuleKey, value: string) => void;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div class="credential-rule-box">
      <h3>{title}</h3>
      <form
        class="credential-rule-add"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = draft.trim();
          if (trimmed === "") return;
          onAdd(ruleKey, trimmed);
          setDraft("");
        }}
      >
        <input
          type="text"
          value={draft}
          placeholder={placeholder}
          aria-label={title}
          data-testid={`cred-rule-input-${ruleKey}`}
          onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
        />
        <button type="submit" data-testid={`cred-rule-add-${ruleKey}`}>
          Add
        </button>
      </form>
      <div class="credential-rule-tags">
        {values.map((val) => (
          <span
            key={val}
            class="credential-rule-tag"
            data-testid={`cred-rule-tag-${ruleKey}-${val}`}
          >
            <span>{val}</span>
            <button
              type="button"
              aria-label={`Remove ${val}`}
              data-testid={`cred-rule-remove-${ruleKey}-${val}`}
              onClick={() => onRemove(ruleKey, val)}
            >
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Settings section for customizing credential detection header and parameter rules. */
export function CredentialRulesSection() {
  const rules = credentialRules.value;
  const [error, setError] = useState<string | null>(null);

  const applyRules = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save credential rules");
    }
  };

  const handleAdd = (key: RuleKey, raw: string) => {
    const current = credentialRules.peek();
    void applyRules(() => saveCredentialRules({ ...current, [key]: [...current[key], raw] }));
  };

  const handleRemove = (key: RuleKey, target: string) => {
    const current = credentialRules.peek();
    void applyRules(() =>
      saveCredentialRules({
        ...current,
        [key]: current[key].filter((item) => item !== target),
      }),
    );
  };

  const hasCustom =
    rules.extraHeaders.length > 0 ||
    rules.excludedHeaders.length > 0 ||
    rules.extraParams.length > 0 ||
    rules.excludedParams.length > 0;

  return (
    <div data-testid="credential-rules-section">
      <p>
        Add custom header or parameter names to treat as credentials, or exclude noisy names from
        highlighting and the Credentials panel.
      </p>
      <div class="credential-rules-grid">
        {RULE_LISTS.map((cfg) => (
          <RuleListBox
            key={cfg.key}
            ruleKey={cfg.key}
            title={cfg.title}
            placeholder={cfg.placeholder}
            values={rules[cfg.key]}
            onAdd={handleAdd}
            onRemove={handleRemove}
          />
        ))}
      </div>
      {error && (
        <div class="credential-rule-error" role="alert" data-testid="cred-rule-error">
          {error}
        </div>
      )}
      <p>
        <button
          type="button"
          data-testid="cred-rule-reset"
          disabled={!hasCustom}
          onClick={() => void applyRules(resetCredentialRules)}
        >
          Reset credential rules to defaults
        </button>
      </p>
    </div>
  );
}
