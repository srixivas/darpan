import type { ComponentChildren } from "preact";
import {
  actionRegistry,
  mac as defaultMac,
  type ActionCtx,
  type ActionDef,
  type ActionRegistry,
} from "../actions";
import { computeActionButtonProps } from "./action-button-props";

export type ActionButtonProps = {
  readonly actionId: string;
  readonly ctx: ActionCtx;
  readonly registry?: ActionRegistry;
  readonly isMac?: boolean;
  readonly plain?: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly showShortcutBadge?: boolean;
  readonly role?: "button" | "menuitem" | "tab" | "option";
  readonly ariaBusy?: boolean;
  readonly onBeforeRun?: () => void;
  readonly children?: ComponentChildren;
};

/**
 * Renders a button backed by an `ActionDef` from the UI action registry.
 * Label, tooltip (with platform shortcut or disabled reason), `aria-keyshortcuts`,
 * `disabled`, semantic classes, and `data-testid` all come from one definition.
 */
export function ActionButton({
  actionId,
  ctx,
  registry = actionRegistry,
  isMac = defaultMac,
  plain,
  className,
  testId,
  disabled,
  disabledReason,
  showShortcutBadge,
  role,
  ariaBusy,
  onBeforeRun,
  children,
}: ActionButtonProps) {
  const action: ActionDef | undefined = registry.getAction(actionId);
  if (!action) return null;

  const computed = computeActionButtonProps(action, ctx, {
    isMac,
    ...(plain !== undefined ? { plain } : {}),
    ...(className !== undefined ? { className } : {}),
    ...(testId !== undefined ? { testId } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
    ...(disabledReason !== undefined ? { disabledReason } : {}),
    ...(showShortcutBadge !== undefined ? { showShortcutBadge } : {}),
  });

  return (
    <button
      type="button"
      class={computed.className}
      role={role}
      data-testid={computed.testId}
      disabled={computed.disabled}
      aria-busy={ariaBusy}
      title={computed.title}
      aria-keyshortcuts={computed.ariaKeyShortcuts}
      onClick={() => {
        if (computed.disabled) return;
        onBeforeRun?.();
        void action.run(ctx);
      }}
    >
      {children !== undefined ? (
        children
      ) : computed.shortcutText !== undefined ? (
        <>
          {computed.label} <kbd>{computed.shortcutText}</kbd>
        </>
      ) : (
        computed.label
      )}
    </button>
  );
}
