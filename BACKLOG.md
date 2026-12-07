# Backlog

Small ideas and deferred work. Substantial items live as GitHub issues (see `ROADMAP.md`). Move an item into a phase plan when it is
picked up; delete it when done.

## Features

- **Multi-tab capture**: attach to several tabs at once with one merged history tagged by tab.
- **Notes and color highlights** on history rows.

## Intercept follow-ups

- Spurious "invalid id" error when a forward races with disabling interception.
- Stale queue item during the `recoverNow` window.
- Test gap: recover racing with forward.
- A dropped queued redirect hop keeps its redirect flag (bounded).
- Lazy-load CodeMirror and `@codemirror/lang-html` (UI bundle is about 200 KB gzip). The popup loads the full
  bundle, CodeMirror included, on every open, so this also cuts popup open latency.
- CurlModal: Escape to close and a focus trap.
- Remember the curl "include cookies" choice.
- Response-stage edits of compressed bodies are headers/status only, since `Content-Length` is the
  encoded size and the decoded size can't be bounded before `getResponseBody`. Spike
  `Fetch.takeResponseBodyAsStream` + `IO.read` for a byte-bounded read (the response must then be
  fulfilled, never continued).
- The queue-full overflow count resets only when the queue empties; consider a dismiss button.

## Engineering

- Playwright traces for the custom persistent context; worker-scoped test server fixture once
  the suite grows.
- CI builds twice (`check` then `test:e2e`); run `playwright test` directly in CI.
- After `restore()`, children are relisted only when interception turns on; History's context column
  shows "other" for older children until then.
- Per-call CDP timeout override, for large `getResponseBody` calls.
- Per-slot ExtraInfo queues are unbounded; cap them.
- The "already attached" message regex on user attach is brittle; match a stable signal instead.
- The UI history store doesn't receive ring evictions: send `removed` ids with history updates, on top of
  the UI-side 5000 entry cap.
- Home/End keys in the tablist.
- e2e for Clear and ↑/↓ keyboard selection.
- `serializeHead` to avoid decoding bodies twice.
- Remove the redundant `structuredClone` in `dto-map`.
- Prune descendant child targets when a parent child detaches.
- Incognito attach and intercept are covered by the manual checklist in `test/e2e/MANUAL.md`.
- `app.css` is about 800 lines; split the popup and narrow layout styles into their own files.
- Scope regexes: star height ≥ 2 is rejected, but polynomial shapes such as `.*a.*b.*c` still pass
  (bounded by the 2 KB tested URL). A linear-time matcher would close this fully.
- Intercept: replace `readPending`/`mustTerminate` with one `read?: "pending" | "stuck"`.
- Intercept: hold the stage toggles in a `stages` record with one `setStage`.
- Split `intercept/engine.test.ts` into request, response and recovery files.
- `intercept/paused.ts` is a grab-bag (ids, conversion, records, scope checks); split it by concept.
- Clear `mustTerminate` when a timed-out body read later resolves.
- Stop logging auto-continue errors for pauses Chrome no longer knows ("Invalid InterceptionId").
- Surface a failed root `Fetch.enable` as intercept state, not a silent no-op.
- Write `DECISIONS.md` and summarize the key CDP facts (P1 and P3b findings) in it; `.plans/` is private.
