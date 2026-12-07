import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import {
  actionRegistry,
  mac as defaultMac,
  type ActionCtx,
  type ActionDef,
  type ActionRegistry,
  type ActionVariant,
} from "../actions";
import { computeActionButtonProps } from "./action-button-props";

export type ActionButtonProps = {
  readonly actionId: string;
  readonly ctx: ActionCtx;
  readonly registry?: ActionRegistry;
  readonly isMac?: boolean;
  readonly plain?: boolean;
  readonly variant?: ActionVariant;
  readonly compact?: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly showShortcutBadge?: boolean;
  readonly role?: "button" | "menuitem" | "tab" | "option";
  readonly tabIndex?: number;
  readonly ariaBusy?: boolean;
  readonly buttonRef?: (el: HTMLButtonElement | null) => void;
  readonly onKeyDown?: (e: KeyboardEvent) => void;
  readonly onBeforeRun?: () => void;
  readonly children?: ComponentChildren;
};

/**
 * Renders a button backed by an `ActionDef` from the UI action registry.
 * Label, icon, variant, tooltip (with platform shortcut or disabled reason),
 * `aria-keyshortcuts`, `aria-describedby`, `disabled`, and `data-testid` all come from one definition.
 */
export function ActionButton({
  actionId,
  ctx,
  registry = actionRegistry,
  isMac = defaultMac,
  plain,
  variant,
  compact,
  className,
  testId,
  disabled,
  disabledReason,
  showShortcutBadge,
  role,
  tabIndex,
  ariaBusy,
  buttonRef,
  onKeyDown,
  onBeforeRun,
  children,
}: ActionButtonProps) {
  const reasonId = useId();
  const action: ActionDef | undefined = registry.getAction(actionId);
  if (!action) return null;

  const computed = computeActionButtonProps(action, ctx, {
    isMac,
    ...(plain !== undefined ? { plain } : {}),
    ...(variant !== undefined ? { variant } : {}),
    ...(compact !== undefined ? { compact } : {}),
    ...(className !== undefined ? { className } : {}),
    ...(testId !== undefined ? { testId } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
    ...(disabledReason !== undefined ? { disabledReason } : {}),
    ...(showShortcutBadge !== undefined ? { showShortcutBadge } : {}),
  });

  const describedBy = computed.disabled && computed.disabledReason ? reasonId : undefined;

  return (
    <>
      <button
        {...(buttonRef !== undefined ? { ref: buttonRef } : {})}
        type="button"
        class={computed.className}
        data-variant={plain ? undefined : computed.variant}
        data-action-id={action.id}
        role={role}
        tabIndex={tabIndex}
        data-testid={computed.testId}
        disabled={computed.disabled}
        aria-busy={ariaBusy}
        aria-describedby={describedBy}
        title={computed.title}
        aria-keyshortcuts={computed.ariaKeyShortcuts}
        onKeyDown={onKeyDown}
        onClick={() => {
          if (computed.disabled) return;
          onBeforeRun?.();
          void action.run(ctx);
        }}
      >
        {children !== undefined ? (
          children
        ) : (
          <>
            {computed.icon !== undefined && (
              <span class="action-icon" aria-hidden="true">
                {computed.icon}
              </span>
            )}
            <span class="action-label">{computed.label}</span>
            {computed.shortcutText !== undefined && (
              <>
                {" "}
                <kbd>{computed.shortcutText}</kbd>
              </>
            )}
          </>
        )}
      </button>
      {describedBy !== undefined && (
        <span id={describedBy} class="sr-only">
          {computed.disabledReason}
        </span>
      )}
    </>
  );
}
