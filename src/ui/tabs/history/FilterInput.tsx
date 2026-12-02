import { useRef, useState } from "preact/hooks";
import { MAX_REGEX_INPUT } from "../../../shared/filter/query";
import { applySuggestion, suggest, tokenAt } from "../../../shared/filter/complete";
import { filterInput, knownHosts } from "../../state/history-filter";

const HINT = 'host:*.example.com method:POST -status:304 mime:json re:regex "quoted text"';
const REGEX_NOTE = `re:pattern tests the first ${MAX_REGEX_INPUT} characters of the URL; other terms see all of it.`;

/** The query box. Suggestions complete the term under the caret, wherever it is in the query. */
export function FilterInput({ invalidId }: { invalidId: string | undefined }) {
  const ref = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(-1);
  const [closed, setClosed] = useState(false);
  const query = filterInput.value;
  const token = tokenAt(query, caret).text;
  const options = closed || token === "" ? [] : suggest(token, knownHosts.value);
  const open = options.length > 0;

  const track = (el: HTMLInputElement): void => {
    setCaret(el.selectionStart ?? el.value.length);
    setActive(-1);
    setClosed(false);
  };

  const accept = (suggestion: string): void => {
    const el = ref.current;
    if (!el) return;
    const next = applySuggestion(query, el.selectionStart ?? caret, suggestion);
    filterInput.value = next.query;
    setCaret(next.caret);
    setActive(-1);
    // The value is rendered after this handler; place the caret once it has landed.
    requestAnimationFrame(() => el.setSelectionRange(next.caret, next.caret));
  };

  return (
    <div class="filter-combo">
      <input
        ref={ref}
        type="text"
        class="filter-input"
        data-testid="filter-input"
        role="combobox"
        aria-label="Filter history"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="filter-suggestions"
        aria-activedescendant={open && active >= 0 ? `filter-opt-${active}` : undefined}
        aria-invalid={invalidId ? "true" : "false"}
        aria-describedby={invalidId}
        placeholder={HINT}
        title={REGEX_NOTE}
        spellcheck={false}
        autocomplete="off"
        value={query}
        onInput={(e) => {
          filterInput.value = e.currentTarget.value;
          track(e.currentTarget);
        }}
        onKeyUp={(e) => {
          if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) track(e.currentTarget);
        }}
        onClick={(e) => track(e.currentTarget)}
        onKeyDown={(e) => {
          if (!open && e.key === "ArrowDown") {
            // Escape closed the list; ArrowDown brings it back.
            setClosed(false);
          } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((active + step + options.length) % options.length);
          } else if (open && (e.key === "Enter" || e.key === "Tab") && active >= 0) {
            e.preventDefault();
            accept(options[active] as string);
          } else if (e.key === "Escape") {
            if (open) setClosed(true);
            else if (query !== "") filterInput.value = "";
            e.preventDefault();
          }
        }}
      />
      {open && (
        <ul
          id="filter-suggestions"
          class="filter-suggestions"
          role="listbox"
          aria-label="Filter suggestions"
          data-testid="filter-suggestions"
        >
          {options.map((o, i) => (
            <li
              key={o}
              id={`filter-opt-${i}`}
              role="option"
              aria-selected={i === active}
              class={i === active ? "active" : undefined}
              // mousedown, not click: the input must keep focus and its caret.
              onMouseDown={(e) => {
                e.preventDefault();
                accept(o);
              }}
            >
              {o}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
