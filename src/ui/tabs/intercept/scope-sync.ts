import type { Scope } from "../../../shared/filter/scope";
import { buildScope, scopeToForm, validateForm, type ScopeForm } from "./scope-form";

/**
 * `seen` is the background scope (as JSON) the form was last compared with; `lastSent` the last
 * scope this page sent, which the background has not necessarily echoed yet.
 */
export type ScopeSync = { form: ScopeForm | null; seen: string | null; lastSent: string | null };

export const EMPTY_SYNC: ScopeSync = { form: null, seen: null, lastSent: null };

/** Seed after the first snapshot, follow the background while untouched, reset when offline. */
export function syncForm(s: ScopeSync, bgScope: Scope, synced: boolean): ScopeSync {
  if (!synced) return EMPTY_SYNC;
  const bg = JSON.stringify(bgScope);
  if (s.form === null) return { form: scopeToForm(bgScope), seen: bg, lastSent: null };
  if (bg === s.seen) return s;
  const untouched = JSON.stringify(buildScope(s.form)) === s.seen;
  return untouched
    ? { form: scopeToForm(bgScope), seen: bg, lastSent: null }
    : { ...s, seen: bg, lastSent: null };
}

/** The scope to send now, or null when the form is invalid or equals what the background has. */
export function pendingScope(s: ScopeSync): Scope | null {
  if (s.form === null || validateForm(s.form) !== null) return null;
  const scope = buildScope(s.form);
  return JSON.stringify(scope) === (s.lastSent ?? s.seen) ? null : scope;
}

export const markSent = (s: ScopeSync, scope: Scope): ScopeSync => ({
  ...s,
  lastSent: JSON.stringify(scope),
});

/** Applies an immediate scope change (e.g. widen to all hosts) without triggering a debounced resend. */
export const widenScopeSync = (s: ScopeSync, scope: Scope): ScopeSync => ({
  form: scopeToForm(scope),
  seen: s.seen,
  lastSent: JSON.stringify(scope),
});
