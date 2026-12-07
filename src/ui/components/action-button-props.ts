import {
  formatAriaShortcut,
  formatShortcutLabel,
  resolveActionLabel,
  resolveActionTitle,
  resolveActionVariant,
  type ActionCtx,
  type ActionDef,
  type ActionVariant,
} from "../actions";

export type ActionButtonOptions = {
  readonly isMac: boolean;
  readonly plain?: boolean;
  readonly variant?: ActionVariant;
  readonly compact?: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly showShortcutBadge?: boolean;
};

export type ComputedActionButtonProps = {
  readonly label: string;
  readonly icon: string | undefined;
  readonly variant: ActionVariant;
  readonly disabled: boolean;
  readonly disabledReason: string | undefined;
  readonly title: string | undefined;
  readonly ariaKeyShortcuts: string | undefined;
  readonly shortcutText: string | undefined;
  readonly className: string | undefined;
  readonly testId: string | undefined;
};

export function computeActionButtonProps(
  action: ActionDef,
  ctx: ActionCtx,
  opts: ActionButtonOptions,
): ComputedActionButtonProps {
  const status = action.enabled(ctx);
  const disabled = Boolean(opts.disabled) || !status.ok;
  const label = resolveActionLabel(action, ctx);
  const variant = opts.variant ?? resolveActionVariant(action);
  const showBadge = opts.showShortcutBadge ?? true;
  const shortcutText =
    showBadge && action.shortcut !== undefined
      ? formatShortcutLabel(action.shortcut, opts.isMac)
      : undefined;
  const ariaKeyShortcuts =
    !disabled && action.shortcut !== undefined
      ? formatAriaShortcut(action.shortcut, opts.isMac)
      : undefined;

  let disabledReason: string | undefined;
  let title: string | undefined;
  if (!status.ok) {
    disabledReason = status.reason;
    title = status.reason;
  } else if (opts.disabled) {
    disabledReason = opts.disabledReason ?? "Unavailable";
    title = disabledReason;
  } else {
    title = resolveActionTitle(action, ctx, opts.isMac);
  }

  const classes: string[] = [];
  if (!opts.plain) {
    classes.push("action-btn", variant);
    if (opts.compact && variant !== "primary" && variant !== "danger" && action.icon) {
      classes.push("action-btn-compact");
    }
  }
  if (opts.className) classes.push(opts.className);

  return {
    label,
    icon: action.icon,
    variant,
    disabled,
    disabledReason,
    title,
    ariaKeyShortcuts,
    shortcutText,
    className: classes.length > 0 ? classes.join(" ") : undefined,
    testId: opts.testId ?? action.testId,
  };
}
