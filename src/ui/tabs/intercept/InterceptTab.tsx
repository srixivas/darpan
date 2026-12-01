import { useEffect } from "preact/hooks";
import { selectedItem } from "../../state/intercept-state";
import { BulkConfirm } from "./BulkConfirm";
import { InterceptBar } from "./InterceptBar";
import { onShortcut } from "./intercept-keys";
import { ItemPanel } from "./ItemPanel";
import { QueueList } from "./QueueList";
import { ResultsPanel } from "./ResultsPanel";
import { ScopeEditor } from "./ScopeEditor";
import { ShortcutSheet } from "./ShortcutSheet";

export function InterceptTab() {
  useEffect(() => {
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);
  const item = selectedItem();

  return (
    <div class="intercept">
      <InterceptBar />
      <ShortcutSheet />
      <BulkConfirm />
      <ResultsPanel />
      <ScopeEditor />
      <div class="intercept-body">
        <QueueList />
        {item ? (
          <ItemPanel key={item.id} item={item} />
        ) : (
          <div class="detail-empty">
            Select a paused item, then press F to forward or D to drop.
          </div>
        )}
      </div>
    </div>
  );
}
