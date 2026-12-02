import { copyText } from "./clipboard";
import { convertActions, type ConvertAction } from "./convert-actions";

/** Characters of a result shown in the popover; Copy always copies the whole value. */
export const MAX_DISPLAY = 100_000;

const button = (label: string, role?: string): HTMLButtonElement => {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  if (role) el.setAttribute("role", role);
  return el;
};

export type MenuHandlers = {
  onAction: (action: ConvertAction) => void;
  onCopy: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
};

export function buildMenu(x: number, y: number, handlers: MenuHandlers): HTMLDivElement {
  const menu = document.createElement("div");
  menu.className = "convert-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Convert selection");
  Object.assign(menu.style, { position: "fixed", left: `${x}px`, top: `${y}px`, zIndex: "1000" });
  menu.addEventListener("keydown", handlers.onKeyDown);
  const copy = button("Copy", "menuitem");
  copy.addEventListener("click", handlers.onCopy);
  menu.append(copy);
  for (const action of convertActions) {
    const item = button(action.label, "menuitem");
    item.addEventListener("click", () => handlers.onAction(action));
    menu.append(item);
  }
  return menu;
}

/** Keeps the menu inside the viewport once its size is known. */
export function clampToViewport(el: HTMLElement, x: number, y: number): void {
  const rect = el.getBoundingClientRect();
  const margin = 8;
  el.style.left = `${Math.min(Math.max(margin, x), Math.max(margin, window.innerWidth - rect.width - margin))}px`;
  el.style.top = `${Math.min(Math.max(margin, y), Math.max(margin, window.innerHeight - rect.height - margin))}px`;
}

export function buildResult(value: string, canCopy: boolean, onClose: () => void): HTMLDivElement {
  const panel = document.createElement("div");
  panel.className = "convert-result";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", canCopy ? "Converted value" : "Conversion error");
  const output = document.createElement("pre");
  output.textContent =
    value.length > MAX_DISPLAY
      ? `${value.slice(0, MAX_DISPLAY)}\n… (truncated, Copy copies all)`
      : value;
  panel.append(output);
  if (canCopy) {
    const copy = button("Copy");
    copy.addEventListener("click", () => {
      void copyText(value).then((ok) => {
        copy.textContent = ok ? "Copied" : "Copy failed";
      });
    });
    panel.append(copy);
  }
  const close = button("Close");
  close.addEventListener("click", onClose);
  panel.append(close);
  // Trap Tab inside the dialog so focus cannot wander back into the editor behind it.
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const items = Array.from(panel.querySelectorAll<HTMLButtonElement>("button"));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  return panel;
}
