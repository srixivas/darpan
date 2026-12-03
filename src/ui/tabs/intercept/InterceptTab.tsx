import { useEffect } from "preact/hooks";
import { selectedItem } from "../../state/intercept-state";
import { BulkConfirm } from "./BulkConfirm";
import { ElsewhereConfirm } from "./EditedElsewhere";
import { InterceptBar } from "./InterceptBar";
import { onShortcut } from "./intercept-keys";
import { ItemPanel } from "./ItemPanel";
import { QueueFullBanner } from "./QueueFullBanner";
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
      <div class="intercept-notices" role="region" aria-label="Interception status">
        <QueueFullBanner />
        <BulkConfirm />
        <ElsewhereConfirm />
        <ResultsPanel />
      </div>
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
