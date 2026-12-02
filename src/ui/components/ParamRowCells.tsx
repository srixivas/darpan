import type { ParamEncoding, ParamRow, ParamValueType } from "../../shared/params";
import {
  formatParamRowForCopy,
  locationBadgeClass,
  markerBadgeClass,
  truncateAriaLabel,
  truncateDisplayText,
} from "./params-helpers";

export function EncodingSelect({
  name,
  encoding,
  onChange,
}: {
  name: string;
  encoding: ParamEncoding;
  onChange: (enc: ParamEncoding) => void;
}) {
  return (
    <select
      class="params-enc"
      data-testid="param-encoding"
      aria-label={`Encoding for ${truncateAriaLabel(name)}`}
      value={encoding}
      onChange={(e) => onChange(e.currentTarget.value as ParamEncoding)}
    >
      <option value="percent">%20</option>
      <option value="form">+</option>
    </select>
  );
}

export function TypeAndBadges({
  row,
  isEditableRow,
  currentType,
  onChangeType,
}: {
  row: ParamRow;
  isEditableRow: boolean;
  currentType: ParamValueType;
  onChangeType: (nextType: ParamValueType) => void;
}) {
  return (
    <div class="params-type-cell">
      {isEditableRow && row.location === "json" ? (
        <select
          class="params-type-select"
          data-testid="param-type-select"
          aria-label={`Type for ${truncateAriaLabel(row.name)}`}
          value={currentType}
          onChange={(e) => onChangeType(e.currentTarget.value)}
        >
          <option value="string">string</option>
          <option value="number">number</option>
          <option value="boolean">boolean</option>
          <option value="null">null</option>
        </select>
      ) : (
        <span class="params-type" data-testid="param-type">
          {row.type}
        </span>
      )}
      {row.badges.map((badge) => (
        <span
          key={badge}
          class={`param-badge param-badge-${markerBadgeClass(badge)}`}
          data-testid="param-badge"
        >
          {badge}
        </span>
      ))}
    </div>
  );
}

export function RowActions({
  row,
  isEditableRow,
  canMoveUp,
  canMoveDown,
  canJumpToRaw,
  onJumpToRaw,
  onMove,
  onRemove,
  onCopy,
}: {
  row: ParamRow;
  isEditableRow: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canJumpToRaw?: boolean | undefined;
  onJumpToRaw?: (() => void) | undefined;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onCopy: (text: string, label: string) => void;
}) {
  const shortName = truncateAriaLabel(row.name);
  return (
    <div class="params-actions">
      {canJumpToRaw && onJumpToRaw && (
        <button
          type="button"
          class="params-btn"
          data-testid="param-jump-raw"
          aria-label={`Jump to ${shortName} in raw view`}
          title="Show in Raw view"
          onClick={onJumpToRaw}
        >
          Raw
        </button>
      )}
      <button
        type="button"
        class="params-btn"
        data-testid="param-copy-name"
        title="Copy Name"
        onClick={() => onCopy(row.name, "Name")}
      >
        Copy Name
      </button>
      <button
        type="button"
        class="params-btn"
        data-testid="param-copy-value"
        title="Copy Value"
        disabled={Boolean(row.readOnly && row.type === "file")}
        onClick={() => onCopy(row.value, "Value")}
      >
        Copy Value
      </button>
      <button
        type="button"
        class="params-btn"
        data-testid="param-copy-row"
        title="Copy Row"
        onClick={() => onCopy(formatParamRowForCopy(row), "Row")}
      >
        Copy Row
      </button>
      {isEditableRow && (
        <>
          <button
            type="button"
            class="params-btn"
            data-testid="param-move-up"
            aria-label={`Move ${shortName} up`}
            disabled={!canMoveUp}
            onClick={() => onMove(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            class="params-btn"
            data-testid="param-move-down"
            aria-label={`Move ${shortName} down`}
            disabled={!canMoveDown}
            onClick={() => onMove(1)}
          >
            ↓
          </button>
          <button
            type="button"
            class="params-btn params-remove"
            data-testid="param-remove"
            aria-label={`Remove ${shortName}`}
            onClick={onRemove}
          >
            Remove
          </button>
        </>
      )}
    </div>
  );
}

export function ParamNarrowDetails({
  row,
  index,
  isEditableRow,
  isUrlEncoded,
  currentType,
  currentEncoding,
  canMoveUp,
  canMoveDown,
  canJumpToRaw,
  onJumpToRaw,
  onChangeType,
  onChangeEncoding,
  onMove,
  onRemove,
  onCopy,
}: {
  row: ParamRow;
  index: number;
  isEditableRow: boolean;
  isUrlEncoded: boolean;
  currentType: ParamValueType;
  currentEncoding: ParamEncoding;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canJumpToRaw?: boolean | undefined;
  onJumpToRaw?: (() => void) | undefined;
  onChangeType: (nextType: ParamValueType) => void;
  onChangeEncoding: (enc: ParamEncoding) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onCopy: (text: string, label: string) => void;
}) {
  return (
    <tr class="params-detail-row" data-testid="param-row-details">
      <td colSpan={3}>
        <div class="params-detail-box">
          <div class="params-detail-meta">
            <span>#{index + 1}</span>
            <span class={`pill param-loc param-loc-${locationBadgeClass(row.location)}`}>
              {row.location}
            </span>
            <TypeAndBadges
              row={row}
              isEditableRow={isEditableRow}
              currentType={currentType}
              onChangeType={onChangeType}
            />
          </div>
          <div class="params-detail-raw">
            <strong>Raw:</strong> <span>{truncateDisplayText(row.rawValue ?? row.value)}</span>
          </div>
          {isEditableRow && isUrlEncoded && (
            <div class="params-detail-enc">
              <span>Encoding:</span>
              <EncodingSelect
                name={row.name}
                encoding={currentEncoding}
                onChange={onChangeEncoding}
              />
            </div>
          )}
          <RowActions
            row={row}
            isEditableRow={isEditableRow}
            canMoveUp={canMoveUp}
            canMoveDown={canMoveDown}
            canJumpToRaw={canJumpToRaw}
            onJumpToRaw={onJumpToRaw}
            onMove={onMove}
            onRemove={onRemove}
            onCopy={onCopy}
          />
        </div>
      </td>
    </tr>
  );
}
