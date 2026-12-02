import { useEffect, useRef, useState } from "preact/hooks";
import { pasteCurlToRepeater } from "../../state/repeater-store";

type Props = { onClose: () => void };

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const OUTSIDE_INERT = ".app-header, .current-tab, .attach-bar";

export function PasteCurlModal({ onClose }: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const backdrop = backdropRef.current;
    const madeInert: HTMLElement[] = [];

    const candidates: HTMLElement[] = [];
    if (backdrop?.parentElement) {
      for (const child of Array.from(backdrop.parentElement.children)) {
        if (child !== backdrop && child instanceof HTMLElement) candidates.push(child);
      }
    }
    const app = backdrop?.closest(".app");
    if (app) {
      for (const el of Array.from(app.querySelectorAll<HTMLElement>(OUTSIDE_INERT))) {
        candidates.push(el);
      }
    }
    for (const el of candidates) {
      if (!el.inert) {
        el.inert = true;
        madeInert.push(el);
      }
    }

    inputRef.current?.focus();

    const getFocusables = (): HTMLElement[] => {
      const modal = modalRef.current;
      if (!modal) return [];
      return Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    };

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      const focusables = getFocusables();
      if (focusables.length === 0) return;
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && modalRef.current?.contains(active);
      if (e.shiftKey) {
        if (!inside || active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    const onFocusIn = (e: FocusEvent): void => {
      const modal = modalRef.current;
      if (!modal) return;
      if (e.target instanceof Node && modal.contains(e.target)) return;
      getFocusables()[0]?.focus();
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      for (const el of madeInert) el.inert = false;
      if (prevFocus?.isConnected) {
        prevFocus.focus();
      } else {
        document
          .querySelector<HTMLElement>('[data-testid="repeater-request-editor"] .cm-content')
          ?.focus();
      }
    };
  }, []);

  function submit(): void {
    const res = pasteCurlToRepeater(text);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onClose();
  }

  return (
    <div
      ref={backdropRef}
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Paste cURL"
      data-testid="paste-curl-modal"
    >
      <div class="modal" ref={modalRef}>
        <h2 class="rep-modal-title">Paste cURL command</h2>
        <textarea
          ref={inputRef}
          rows={8}
          placeholder="curl -X POST https://example.com/api -H 'Content-Type: application/json' -d '{}'"
          value={text}
          data-testid="paste-curl-input"
          onInput={(e) => {
            setText(e.currentTarget.value);
            if (error !== null) setError(null);
          }}
          onKeyDown={(e) => {
            if (!e.isComposing && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
        />
        {error !== null && (
          <p class="rep-error" role="alert" data-testid="paste-curl-error">
            {error}
          </p>
        )}
        <div class="rep-modal-actions">
          <button type="button" class="primary" data-testid="paste-curl-submit" onClick={submit}>
            Create tab
          </button>
          <button type="button" data-testid="paste-curl-cancel" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
