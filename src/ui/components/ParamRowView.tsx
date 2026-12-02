import { useState } from "preact/hooks";
import type { ParamEncoding, ParamRow } from "../../shared/params";
import { EncodingSelect, ParamNarrowDetails, RowActions, TypeAndBadges } from "./ParamRowCells";
import {
  formatFileMetaSummary,
  locationBadgeClass,
  truncateAriaLabel,
  truncateDisplayText,
  type RowDraft,
} from "./params-helpers";

type Props = {
  row: ParamRow;
  index: number;
  editable: boolean;
  draft: RowDraft | undefined;
  encoding: ParamEncoding;
  canMoveUp: boolean;
  canMoveDown: boolean;
  expanded: boolean;
  hasSpanAction: boolean;
  onToggleExpand: () => void;
  onRowClick: () => void;
  onDraftChange: (patch: RowDraft) => void;
  onEdit: (next: RowDraft, keepDraftWhileFocused: boolean) => void;
  onBlurInput: () => void;
  onRemove: () => void;
  onMove: (delta: -1 | 1) => void;
  onCopy: (text: string, label: string) => void;
};

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("button, input, select, textarea, a, label") !== null;
}

export function ParamRowView({
  row,
  index,
  editable,
  draft,
  encoding,
  canMoveUp,
  canMoveDown,
  expanded,
  hasSpanAction,
  onToggleExpand,
  onRowClick,
  onDraftChange,
  onEdit,
  onBlurInput,
  onRemove,
  onMove,
  onCopy,
}: Props) {
  const [focusedMultiline, setFocusedMultiline] = useState<boolean | null>(null);
  const isEditableRow = editable && !row.readOnly;
  const isUrlEncoded = row.location === "query" || row.location === "form";
  const isJson = row.location === "json";
  const currentName = draft?.name ?? row.name;
  const currentValue = draft?.value ?? row.value;
  const currentType = draft?.valueType ?? row.type;
  const currentEncoding = draft?.encoding ?? encoding;
  const valueHasNewline = currentValue.includes("\n") || currentValue.includes("\r");
  const multiline = focusedMultiline ?? valueHasNewline;
  const shortName = truncateAriaLabel(row.name);

  const clickable = hasSpanAction && row.span !== undefined;

  function handleNameBlur(): void {
    if (isJson && draft?.name !== undefined && draft.name !== row.name) {
      onEdit({ name: draft.name }, false);
      return;
    }
    onBlurInput();
  }

  return (
    <>
      <tr
        class={clickable ? "params-row clickable" : "params-row"}
        data-testid="param-row"
        data-param-id={row.id}
        title={clickable ? "Click row to select in raw view" : undefined}
        onClick={(e) => {
          if (clickable && !isInteractiveTarget(e.target)) onRowClick();
        }}
      >
        <td class="params-col-idx">{index + 1}</td>
        <td class="params-col-loc">
          <span class={`pill param-loc param-loc-${locationBadgeClass(row.location)}`}>
            {row.location}
          </span>
        </td>
        <td class="params-col-name">
          {isEditableRow ? (
            <input
              type="text"
              class="params-input"
              data-testid="param-name-input"
              aria-label={`Name for ${shortName}`}
              value={currentName}
              onInput={(e) => {
                const nextName = e.currentTarget.value;
                if (isJson) {
                  onDraftChange({ name: nextName });
                } else {
                  onEdit(
                    { name: nextName, ...(isUrlEncoded ? { encoding: currentEncoding } : {}) },
                    true,
                  );
                }
              }}
              onKeyDown={(e) => {
                if (isJson && e.key === "Enter") {
                  e.preventDefault();
                  onEdit({ name: e.currentTarget.value }, false);
                }
              }}
              onBlur={handleNameBlur}
            />
          ) : (
            <span class="params-text" data-testid="param-name">
              {truncateDisplayText(row.name)}
            </span>
          )}
        </td>
        <td class="params-col-val">
          {row.readOnly && row.fileMeta ? (
            <span class="params-file-meta" data-testid="param-file-meta">
              {formatFileMetaSummary(row.fileMeta)}
            </span>
          ) : isEditableRow ? (
            <div class="params-val-edit">
              {multiline ? (
                <textarea
                  rows={2}
                  class="params-input params-textarea"
                  data-testid="param-value-input"
                  aria-label={`Value for ${shortName}`}
                  value={currentValue}
                  onFocus={() => setFocusedMultiline(true)}
                  onInput={(e) =>
                    onEdit(
                      {
                        value: e.currentTarget.value,
                        ...(isUrlEncoded
                          ? { encoding: currentEncoding }
                          : isJson
                            ? { valueType: currentType }
                            : {}),
                      },
                      true,
                    )
                  }
                  onBlur={() => {
                    setFocusedMultiline(null);
                    onBlurInput();
                  }}
                />
              ) : (
                <input
                  type="text"
                  class="params-input"
                  data-testid="param-value-input"
                  aria-label={`Value for ${shortName}`}
                  value={currentValue}
                  onFocus={() => setFocusedMultiline(false)}
                  onInput={(e) =>
                    onEdit(
                      {
                        value: e.currentTarget.value,
                        ...(isUrlEncoded
                          ? { encoding: currentEncoding }
                          : isJson
                            ? { valueType: currentType }
                            : {}),
                      },
                      true,
                    )
                  }
                  onBlur={() => {
                    setFocusedMultiline(null);
                    onBlurInput();
                  }}
                />
              )}
              {isUrlEncoded && (
                <EncodingSelect
                  name={row.name}
                  encoding={currentEncoding}
                  onChange={(enc) => onEdit({ encoding: enc }, false)}
                />
              )}
            </div>
          ) : (
            <span class="params-text" data-testid="param-value">
              {truncateDisplayText(row.value)}
            </span>
          )}
        </td>
        <td class="params-col-raw">
          <span class="params-raw" data-testid="param-raw">
            {truncateDisplayText(row.rawValue ?? row.value)}
          </span>
        </td>
        <td class="params-col-type">
          <TypeAndBadges
            row={row}
            isEditableRow={isEditableRow}
            currentType={currentType}
            onChangeType={(nextType) => onEdit({ valueType: nextType }, false)}
          />
        </td>
        <td class="params-col-actions">
          <button
            type="button"
            class="params-btn params-narrow-toggle"
            data-testid="param-expand"
            aria-expanded={expanded}
            onClick={onToggleExpand}
          >
            {expanded ? "Hide" : "Details"}
          </button>
          <div class="params-wide-actions">
            <RowActions
              row={row}
              isEditableRow={isEditableRow}
              canMoveUp={canMoveUp}
              canMoveDown={canMoveDown}
              canJumpToRaw={clickable}
              onJumpToRaw={onRowClick}
              onMove={onMove}
              onRemove={onRemove}
              onCopy={onCopy}
            />
          </div>
        </td>
      </tr>
      {expanded && (
        <ParamNarrowDetails
          row={row}
          index={index}
          isEditableRow={isEditableRow}
          isUrlEncoded={isUrlEncoded}
          currentType={currentType}
          currentEncoding={currentEncoding}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          canJumpToRaw={clickable}
          onJumpToRaw={onRowClick}
          onChangeType={(nextType) => onEdit({ valueType: nextType }, false)}
          onChangeEncoding={(enc) => onEdit({ encoding: enc }, false)}
          onMove={onMove}
          onRemove={onRemove}
          onCopy={onCopy}
        />
      )}
    </>
  );
}
