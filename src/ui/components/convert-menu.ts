import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { claimActiveMenu } from "./action-menu-state";
import { copyText } from "./clipboard";
import type { ConvertAction } from "./convert-actions";
import { buildMenu, buildResult, clampToViewport } from "./convert-dom";

type CapturedSelection = {
  from: number;
  to: number;
  text: string;
};

// Ensures at most one result dialog is open across multiple MessageViewer instances.
let activeCloseResult: (() => void) | null = null;

/** CodeMirror context menu shared by editable and read-only message views. */
export const convertMenu = ViewPlugin.fromClass(
  class {
    private menu: HTMLDivElement | null = null;
    private resultPanel: HTMLDivElement | null = null;
    private releaseActiveMenu: (() => void) | null = null;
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
        const caret = this.view.coordsAtPos(this.view.state.selection.main.head);
        const rect = this.view.dom.getBoundingClientRect();
        this.open(caret?.left ?? rect.left + 20, caret?.bottom ?? rect.top + 20, captured);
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
      if (event.key === "Tab") {
        this.close();
        this.view.focus();
        return;
      }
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
      this.releaseActiveMenu = claimActiveMenu(() => this.close());
      const menu = buildMenu(x, y, {
        onKeyDown: this.onMenuKeyDown,
        onCopy: () => {
          this.close();
          void copyText(captured.text);
          this.view.focus();
        },
        onAction: (action) => this.runAction(action, captured),
      });
      this.menu = menu;
      document.body.append(menu);
      clampToViewport(menu, x, y);
      this.syncDocumentListeners();
      menu.querySelector("button")?.focus();
    }

    private runAction(action: ConvertAction, captured: CapturedSelection) {
      const result = action.run(captured.text);
      this.close();
      if (!result.ok) {
        this.showResult(`Conversion failed: ${result.error}`, false);
        return;
      }
      const editable = !this.view.state.readOnly && this.view.contentDOM.isContentEditable;
      if (editable && !action.inspectOnly && !result.binary) {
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
    }

    private showResult(value: string, canCopy: boolean) {
      activeCloseResult?.();
      activeCloseResult = this.closeResultBound;
      const panel = buildResult(value, canCopy, () => {
        this.closeResult();
        this.view.focus();
      });
      this.resultPanel = panel;
      document.body.append(panel);
      this.syncDocumentListeners();
      panel.querySelector("button")?.focus();
    }

    private close() {
      this.releaseActiveMenu?.();
      this.releaseActiveMenu = null;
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
