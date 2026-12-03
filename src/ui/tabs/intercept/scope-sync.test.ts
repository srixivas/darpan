import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE, type Scope } from "../../../shared/filter/scope";
import { buildScope, scopeToForm } from "./scope-form";
import { EMPTY_SYNC, markSent, pendingScope, syncForm, widenScopeSync } from "./scope-sync";

const bg: Scope = { ...DEFAULT_SCOPE, methods: ["POST"] };

describe("scope sync", () => {
  it("does not seed before the first snapshot and resets on reconnect", () => {
    expect(syncForm(EMPTY_SYNC, DEFAULT_SCOPE, false)).toEqual(EMPTY_SYNC);
    const seeded = syncForm(EMPTY_SYNC, bg, true);
    expect(seeded.form?.methods).toEqual(["POST"]);
    expect(syncForm(seeded, bg, false)).toEqual(EMPTY_SYNC);
  });
  it("re-seeds from the background while the form is untouched", () => {
    const s = syncForm(EMPTY_SYNC, DEFAULT_SCOPE, true);
    const next = syncForm(s, bg, true);
    expect(next.form?.methods).toEqual(["POST"]);
  });
  it("keeps the user's edits when the background scope changes", () => {
    let s = syncForm(EMPTY_SYNC, DEFAULT_SCOPE, true);
    s = { ...s, form: { ...(s.form ?? scopeToForm(DEFAULT_SCOPE)), includeText: "api" } };
    const next = syncForm(s, bg, true);
    expect(next.form?.includeText).toBe("api");
    expect(next.seen).toBe(JSON.stringify(bg));
  });
  it("sends only a changed scope, comparing with the last sent one", () => {
    const s = syncForm(EMPTY_SYNC, DEFAULT_SCOPE, true);
    expect(pendingScope(s)).toBeNull();
    const edited = { ...s, form: { ...(s.form ?? scopeToForm(DEFAULT_SCOPE)), includeText: "x" } };
    const scope = pendingScope(edited);
    expect(scope).toEqual(buildScope(edited.form as NonNullable<typeof edited.form>));
    const sent = markSent(edited, scope as Scope);
    expect(pendingScope(sent)).toBeNull();
    // Editing back to the background's value still has to be sent.
    const back = { ...sent, form: scopeToForm(DEFAULT_SCOPE) };
    expect(pendingScope(back)).toEqual(DEFAULT_SCOPE);
  });
  it("never sends an invalid scope", () => {
    const s = syncForm(EMPTY_SYNC, DEFAULT_SCOPE, true);
    const bad = {
      ...s,
      form: { ...scopeToForm(DEFAULT_SCOPE), includeText: "(", includeRegex: true },
    };
    expect(pendingScope(bad)).toBeNull();
  });
  it("widenScopeSync clears include immediately without scheduling a duplicate send", () => {
    const seeded: Scope = {
      ...DEFAULT_SCOPE,
      include: [{ pattern: "^https?://example\\.com/", regex: true }],
    };
    const s = syncForm(EMPTY_SYNC, seeded, true);
    const widened = widenScopeSync(s, DEFAULT_SCOPE);
    expect(widened.form?.includeText).toBe("");
    expect(pendingScope(widened)).toBeNull();
  });
});
