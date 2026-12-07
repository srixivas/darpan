import { computed } from "@preact/signals";
import { memo } from "preact/compat";
import { useMemo } from "preact/hooks";
import type { PausedItemDto } from "../../../shared/dto";
import { Pill } from "../../components/Pill";
import { drafts } from "../../state/intercept-state";
import { editedElsewhere } from "../../state/intercept-store";
import { Age } from "./Age";
import { EditedElsewhereMark } from "./EditedElsewhere";
import { QUEUE_ROW_HEIGHT } from "./queue-window";

export const optionId = (id: string): string => `qitem-${id.replace(/[^\w-]/g, "_")}`;

/** Re-renders only when this item's draft appears or disappears, not on every keystroke in it. */
function EditedMark({ id }: { id: string }) {
  const edited = useMemo(() => computed(() => drafts.value.has(id)), [id]);
  return edited.value ? (
    <span role="img" aria-label="edited" title="Unsent edits">
      ✎
    </span>
  ) : null;
}

type Props = {
  item: PausedItemDto;
  index: number;
  size: number;
  selected: boolean;
  checked: boolean;
  /** Some row is ticked, so aria-selected reports ticks instead of the cursor. */
  selecting: boolean;
  onPick: (e: MouseEvent, item: PausedItemDto) => void;
  onContextMenu: (e: MouseEvent, item: PausedItemDto) => void;
  onToggle: (id: string) => void;
};

/**
 * One queue row. Memoized on primitives plus the item's identity (which changes only when its
 * revision does), so a queue message re-renders just the rows it touched.
 */
export const QueueRow = memo(function QueueRow({
  item,
  index,
  size,
  selected,
  checked,
  selecting,
  onPick,
  onContextMenu,
  onToggle,
}: Props) {
  return (
    <div
      class="qrow"
      role="none"
      style={{ top: `${index * QUEUE_ROW_HEIGHT}px`, height: `${QUEUE_ROW_HEIGHT}px` }}
    >
      <input
        type="checkbox"
        aria-label={`Select ${item.method} ${item.url} for bulk action`}
        checked={checked}
        onChange={() => onToggle(item.id)}
      />
      <div
        id={optionId(item.id)}
        role="option"
        aria-selected={selecting ? checked : selected}
        aria-setsize={size}
        aria-posinset={index + 1}
        class={`qitem${selected ? " selected" : ""}`}
        data-testid="queue-item"
        data-id={item.id}
        data-stage={item.stage}
        onClick={(e) => onPick(e, item)}
        onContextMenu={(e) => onContextMenu(e, item)}
      >
        <span class={`stage ${item.stage}`}>{item.stage === "request" ? "REQ" : "RESP"}</span>
        <Pill kind="method" value={item.method} />
        {item.status !== undefined && (
          <Pill
            kind="status"
            value={{ state: "complete", status: item.status }}
            text={item.status}
          />
        )}
        <span class="q-url" title={item.url}>
          {item.url}
        </span>
        <span class="q-meta">
          {item.resourceType} · <Age pausedAt={item.pausedAt} />
        </span>
        <EditedMark id={item.id} />
        {editedElsewhere(drafts.peek(), item) && <EditedElsewhereMark />}
      </div>
    </div>
  );
});
