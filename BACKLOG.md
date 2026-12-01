# Backlog

Ideas and deferred work not yet scheduled into a phase. Move an item into a phase plan when it is
picked up; delete it when done.

## Features

- **Follow popups and child tabs**: auto-attach to tabs opened by the attached tab
  (`window.open`, `target=_blank`; match `chrome.tabs.onCreated` by `openerTabId`). Useful for
  OAuth/SSO flows.
- **Multi-tab capture**: attach to several tabs at once with one merged history tagged by tab.
- **Match & replace rules** for requests and responses.
- **Intruder-lite**: replay one request with a payload list; low default rate, concurrency 1,
  auto-pause on 429.
- **WebSocket frames** via `Network.webSocketFrame*` events.
- **Comparer**: side-by-side diff of two responses.
- **Notes and color highlights** on history rows.
- **Themes & skins** — color schemes (Dracula, monochrome, Solarized, high-contrast) for text/editors + full emoji/icon skin (default colorful), plus genre skins (pixel, creatures, animals, castle) — original art only.

- **Intercept editor undo/redo and search**: needs `@codemirror/commands` (history, search keymap), not currently a dependency.

## Engineering

- e2e assertions on the test server's `received` log use `expect.poll`. _(target: P3)_
- Playwright traces for the custom persistent context; worker-scoped test server fixture once
  the suite grows.
- CI builds twice (`check` then `test:e2e`); run `playwright test` directly in CI.
- After `restore()`, children are relisted only when interception turns on; History's context column
  shows "other" for older children until then.
- `intercept.state` resends every queued item's raw text (up to 2 MB each) on every change; send
  per-item upserts if queues grow large.
- Per-call CDP timeout override, for large `getResponseBody` calls.
- History memory budget: `maxBodyBytes` checks the encoded size, so add a total ring byte budget. Decoded
  bodies (e.g. gzip bombs) go over the port in full, so cap the decoded size too. _(target: P7)_
- Per-slot ExtraInfo queues are unbounded; cap them.
- The "already attached" message regex on user attach is brittle; match a stable signal instead.
- The UI history store doesn't receive ring evictions: send `removed` ids with history updates, on top of
  the UI-side 5000 entry cap.
- Entry ids restart after a service worker restart; add a background instance id so the UI can
  tell stale ids apart. _(target: P7)_
- Lazy-load `@codemirror/lang-html`.
- Home/End keys in the tablist.
- e2e for Clear and ↑/↓ keyboard selection.
- `serializeHead` to avoid decoding bodies twice.
- Remove the redundant `structuredClone` in `dto-map`.
- Prune descendant child targets when a parent child detaches.
- **Never persist incognito traffic** when history persistence lands _(target: P7)_
- **Regex safety for scope rules**: the nested-quantifier heuristic is bypassable (`((a+))+`,
  `(a|aa)+`); a slow regex blocks the service worker and every pause — consider a linear-time
  matcher or a time budget.
- Intercept: replace `readPending`/`mustTerminate` with one `read?: "pending" | "stuck"`.
- Intercept: hold the stage toggles in a `stages` record with one `setStage`.
- Split `intercept/engine.test.ts` into request, response and recovery files.
- `intercept/paused.ts` is a grab-bag (ids, conversion, records, scope checks); split it by concept.
- Clear `mustTerminate` when a timed-out body read later resolves.
- Start a response body read only after the `readPending` save has landed (`queue.saved()`).
- Stop logging auto-continue errors for pauses Chrome no longer knows ("Invalid InterceptionId").
- Surface a failed root `Fetch.enable` as intercept state, not a silent no-op.
- Summarize the key CDP facts (P1 and P3b findings) in `DECISIONS.md`; `.plans/` is private.

## Release

- **GitHub Releases workflow** _(target: right after the P3 MVP check, first release `v0.1.0`)_:
  `npm version` bumps `package.json` and a script syncs `manifest.json`; pushing a `v*` tag runs
  full CI, builds, zips `dist/` as `darpan-vX.Y.Z.zip` and creates a GitHub Release with generated
  notes. `contents: write` only on that job; no secrets.

## Before going public

- **Chrome Web Store** publishing (unlisted first): developer account, privacy policy, listing
  assets, review of the `debugger` permission; automated upload via OAuth secrets in Actions.

- Choose a license and add `LICENSE` (package.json is `UNLICENSED` for now).
- Write `README.md` and `DECISIONS.md`.
