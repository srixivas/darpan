import {
  base64Decode,
  base64Encode,
  hexDecode,
  hexEncode,
  htmlDecode,
  htmlEncode,
  jwtDecode,
  type Result,
  urlDecode,
  urlEncode,
} from "../../shared/convert";
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { copyText } from "./clipboard";

type Action = {
  label: string;
  run: (text: string) => Result;
  inspectOnly?: boolean;
};

type CapturedSelection = {
  from: number;
  to: number;
  text: string;
};

const actions: Action[] = [
  { label: "Base64 encode", run: base64Encode },
  { label: "Base64 decode", run: base64Decode },
  { label: "Base64 URL-safe encode", run: (s) => base64Encode(s, true) },
  { label: "URL encode (component)", run: urlEncode },
  { label: "URL decode (component)", run: urlDecode },
  { label: "URL encode (form)", run: (s) => urlEncode(s, "form") },
  { label: "URL decode (form)", run: (s) => urlDecode(s, "form") },
  { label: "JWT decode", run: jwtDecode, inspectOnly: true },
  { label: "Hex encode", run: hexEncode },
  { label: "Hex decode", run: hexDecode },
  { label: "HTML entity encode", run: htmlEncode },
  { label: "HTML entity decode", run: htmlDecode },
];

// Ensures at most one result dialog is open across multiple MessageViewer instances.
let activeCloseResult: (() => void) | null = null;

/** CodeMirror context menu shared by editable and read-only message views. */
export const convertMenu = ViewPlugin.fromClass(
  class {
    private menu: HTMLDivElement | null = null;
    private resultPanel: HTMLDivElement | null = null;
    private listeningDocument = false;
    private readonly closeResultBound = () => this.closeResult();

    constructor(private readonly view: EditorView) {
      view.dom.addEventListener("contextmenu", this.onContextMenu);
      view.dom.addEventListener("keydown", this.onKeyDown);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) this.close();
    }

    private captureSelection(): CapturedSelection | null {
      const { from, to } = this.view.state.selection.main;
      const text = this.view.state.sliceDoc(from, to);
      return text ? { from, to, text } : null;
    }

    private onContextMenu = (event: MouseEvent) => {
      const captured = this.captureSelection();
      if (!captured) return;
      event.preventDefault();
      this.open(event.clientX, event.clientY, captured);
    };

    private onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        const captured = this.captureSelection();
        if (!captured) return;
        event.preventDefault();
        const rect = this.view.dom.getBoundingClientRect();
        this.open(rect.left + 20, rect.top + 20, captured);
      }
    };

    private onDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (this.menu && !(target instanceof Node && this.menu.contains(target))) this.close();
      if (this.resultPanel && !(target instanceof Node && this.resultPanel.contains(target)))
        this.closeResult();
    };

    private onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (this.menu) {
        event.preventDefault();
        event.stopPropagation();
        this.close();
        this.view.focus();
      } else if (this.resultPanel) {
        event.preventDefault();
        event.stopPropagation();
        this.closeResult();
        this.view.focus();
      }
    };

    private onMenuKeyDown = (event: KeyboardEvent) => {
      if (!this.menu) return;
      const items = Array.from(this.menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
      if (items.length === 0) return;
      const current = document.activeElement;
      const index = current instanceof HTMLButtonElement ? items.indexOf(current) : -1;
      let next: number | null = null;
      if (event.key === "ArrowDown") next = (index + 1) % items.length;
      else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = items.length - 1;
      if (next === null) return;
      event.preventDefault();
      items[next]?.focus();
    };

    private syncDocumentListeners() {
      const active = this.menu !== null || this.resultPanel !== null;
      if (active === this.listeningDocument) return;
      if (active) {
        document.addEventListener("pointerdown", this.onDocumentPointerDown, true);
        document.addEventListener("keydown", this.onDocumentKeyDown, true);
      } else {
        document.removeEventListener("pointerdown", this.onDocumentPointerDown, true);
        document.removeEventListener("keydown", this.onDocumentKeyDown, true);
      }
      this.listeningDocument = active;
    }

    private open(x: number, y: number, captured: CapturedSelection) {
      this.close();
      const menu = document.createElement("div");
      menu.className = "convert-menu";
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", "Convert selection");
      Object.assign(menu.style, {
        position: "fixed",
        left: `${x}px`,
        top: `${y}px`,
        zIndex: "1000",
      });
      menu.addEventListener("keydown", this.onMenuKeyDown);
      const editable = !this.view.state.readOnly && this.view.contentDOM.isContentEditable;
      for (const action of actions) {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("role", "menuitem");
        button.textContent = action.label;
        button.addEventListener("click", () => {
          const result = action.run(captured.text);
          this.close();
          if (!result.ok) {
            this.showResult(`Conversion failed: ${result.error}`, false);
            return;
          }
          if (editable && !action.inspectOnly) {
            if (captured.to <= this.view.state.doc.length) {
              this.view.dispatch({
                changes: { from: captured.from, to: captured.to, insert: result.value },
                selection: { anchor: captured.from + result.value.length },
                userEvent: "input.convert",
              });
            }
            this.view.focus();
          } else {
            this.showResult(result.value, true);
          }
        });
        menu.append(button);
      }
      this.menu = menu;
      document.body.append(menu);
      const rect = menu.getBoundingClientRect();
      const margin = 8;
      const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
      const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
      menu.style.left = `${Math.min(Math.max(margin, x), maxLeft)}px`;
      menu.style.top = `${Math.min(Math.max(margin, y), maxTop)}px`;
      this.syncDocumentListeners();
      menu.querySelector("button")?.focus();
    }

    private showResult(value: string, canCopy: boolean) {
      activeCloseResult?.();
      activeCloseResult = this.closeResultBound;
      const panel = document.createElement("div");
      panel.className = "convert-result";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", canCopy ? "Converted value" : "Conversion error");
      const output = document.createElement("pre");
      output.textContent = value;
      panel.append(output);
      if (canCopy) {
        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = "Copy";
        copy.addEventListener("click", () => {
          void copyText(value).then((ok) => {
            copy.textContent = ok ? "Copied" : "Copy failed";
          });
        });
        panel.append(copy);
      }
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Close";
      close.addEventListener("click", () => {
        this.closeResult();
        this.view.focus();
      });
      panel.append(close);
      this.resultPanel = panel;
      document.body.append(panel);
      this.syncDocumentListeners();
      panel.querySelector("button")?.focus();
    }

    private close() {
      this.menu?.remove();
      this.menu = null;
      this.syncDocumentListeners();
    }

    private closeResult() {
      if (activeCloseResult === this.closeResultBound) activeCloseResult = null;
      this.resultPanel?.remove();
      this.resultPanel = null;
      this.syncDocumentListeners();
    }

    destroy() {
      this.close();
      this.closeResult();
      this.view.dom.removeEventListener("contextmenu", this.onContextMenu);
      this.view.dom.removeEventListener("keydown", this.onKeyDown);
    }
  },
);
