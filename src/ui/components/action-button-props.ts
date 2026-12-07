import {
  formatAriaShortcut,
  formatShortcutLabel,
  resolveActionLabel,
  resolveActionTitle,
  type ActionCtx,
  type ActionDef,
} from "../actions";

export type ActionButtonOptions = {
  readonly isMac: boolean;
  readonly plain?: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly showShortcutBadge?: boolean;
};

export type ComputedActionButtonProps = {
  readonly label: string;
  readonly disabled: boolean;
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
  const showBadge = opts.showShortcutBadge ?? true;
  const shortcutText =
    showBadge && action.shortcut !== undefined
      ? formatShortcutLabel(action.shortcut, opts.isMac)
      : undefined;
  const ariaKeyShortcuts =
    !disabled && action.shortcut !== undefined
      ? formatAriaShortcut(action.shortcut, opts.isMac)
      : undefined;

  let title: string | undefined;
  if (!status.ok) {
    title = status.reason;
  } else if (opts.disabled) {
    title = opts.disabledReason ?? "Unavailable";
  } else {
    title = resolveActionTitle(action, ctx, opts.isMac);
  }

  const classes: string[] = [];
  if (!opts.plain) {
    if (action.primary) classes.push("primary");
    if (action.danger) classes.push("danger");
    if (action.secondary) classes.push("secondary");
  }
  if (opts.className) classes.push(opts.className);

  return {
    label,
    disabled,
    title,
    ariaKeyShortcuts,
    shortcutText,
    className: classes.length > 0 ? classes.join(" ") : undefined,
    testId: opts.testId ?? action.testId,
  };
}
