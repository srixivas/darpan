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

## Engineering

- Per-environment TypeScript configs (background: WebWorker + chrome; ui: DOM + chrome;
  tests/config: node) so each context only sees the globals it really has. _(target: P2)_
- Port trust: add a regression test that a sibling path (`src/ui-evil/`) is rejected. _(target: P2)_
- `isBgToUi` runtime guard for messages from the service worker. _(target: P2)_
- UI reconnects its port after a service-worker restart and re-syncs state. _(target: P2)_
- ARIA roles for the tab bar (`tablist` / `tab` / `tabpanel`). _(target: P2)_
- e2e assertions on the test server's `received` log use `expect.poll`. _(target: P3)_
- Playwright traces for the custom persistent context; worker-scoped test server fixture once
  the suite grows.
- CI builds twice (`check` then `test:e2e`); run `playwright test` directly in CI.
- `restore()` doesn't relist children attached before restore. P3 needs child sessionIds for
  `Fetch.enable`, so spike whether `setAutoAttach` re-emits them. _(target: P3)_
- Per-call CDP timeout override, for large `getResponseBody` calls.
- History memory budget: `maxBodyBytes` checks the encoded size, so add a total ring byte budget. _(target: P7)_
- Prune descendant child targets when a parent child detaches.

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
