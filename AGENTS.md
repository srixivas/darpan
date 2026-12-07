# AGENTS.md

Guidelines for anyone — human or AI agent — working on Darpan.

## What this is

Darpan is a Chrome (Manifest V3) extension for authorized web security testing: HTTP history,
request/response intercept, repeater, copy-as-curl and a live dashboard. Every request is sent by
Chrome's own network stack through `chrome.debugger` and the Chrome DevTools Protocol (CDP), so the
browser's TLS/HTTP2 fingerprint, cookies and connections are untouched. No proxy, no certificates,
no native helper, and the extension makes network calls of its own only from the opt-in AI assist
plugin, only to the enabled provider, only after user confirmation.

## Stack

TypeScript (strict) · Vite · Preact + @preact/signals · CodeMirror 6 (bundled) · Vitest · Playwright ·
ESLint + Prettier · Node 22.

## Commands

```sh
npm ci                 # install
npm run dev            # watch build into dist/
npm run build          # production build → dist/ (load unpacked at chrome://extensions)
npm run typecheck
npm run lint
npm test               # unit tests (Vitest)
npm run tokens         # regenerate src/ui/theme/tokens.css after editing a theme profile
npm run test:e2e       # Playwright e2e against test/server
npm run check          # typecheck + lint + unit + build — must pass before any PR
```

## Layout

```
src/background/   service worker: session (attach/detach, child targets), capture, intercept, repeater
src/shared/       pure logic: http, curl, filter, endpoint, converters, har, messages, types
src/store/        IndexedDB + chrome.storage persistence
src/ui/           Preact app: tabs/, components/, state/
test/server/      local Node test server used by e2e
test/e2e/         Playwright specs
```

## Architecture rules

- `src/shared/` is pure: no `chrome.*`, no DOM, no Preact. Everything here gets unit tests.
- `background/` and `ui/` communicate only through the typed protocol in `src/shared/messages.ts`.
- All CDP calls go through the typed wrapper in `src/background/session/` so they can be faked in tests.
- Never call `Runtime.enable`. Use `Runtime.evaluate` only on demand (Repeater). Enable only the CDP
  domains a feature needs.
- Paused requests must never hang a page: on UI disconnect or service-worker restart, continue them.
- Binary bodies round-trip losslessly (base64). When fulfilling, make `Content-Encoding` and
  `Content-Length` match the body actually sent.
- Minimal permissions: `debugger`, `storage`, `tabs`, `unlimitedStorage`, `sidePanel` (the docked side panel and opening it on icon click). Adding one needs a stated reason. The only
  optional hosts are the AI assist plugin's six provider origins (four cloud APIs, `localhost`,
  `127.0.0.1`): requested one at a time on a click, and removed when the plugin is turned off.
- No new runtime dependency without a clear need; prefer a small local implementation.
- If CDP behaves differently from what a spec or task assumes, report it — don't silently work around it.

## Code style

- Small, single-purpose modules; one concept per file; files over ~300 lines are a smell.
- Named exports, explicit types at module boundaries, no `any` (use `unknown` and narrow).
- Readable over clever. Comments explain _why_, not _what_. No dead code, no commented-out code,
  no stray TODOs without an issue.
- Errors are handled where they can be acted on; CDP failures surface to the UI as state, not console noise.

## Testing

- Test-first for logic. Unit tests sit next to code as `*.test.ts`.
- Every `shared/` module has unit tests covering edge cases (binary, empty, malformed, huge input).
- Every user-visible feature has at least one Playwright e2e that proves real behavior against the
  test server (e.g. the server actually received the edited request).
- A change is done only when `npm run check` and the relevant e2e pass. Report failures honestly.

## Repository hygiene (this repo will be public)

- Commit only what is needed to build, test and run the extension.
- Never commit secrets, tokens, `.env` files, captured traffic, or real-site fixtures.
- Never commit PII or system information: no absolute paths, usernames, home directories, hostnames,
  machine/OS details, personal emails or real names in code, tests, fixtures, logs or commit messages.
  Use `example.com`/`localhost` and generic names in tests.
- Planning notes and scratch files live in the gitignored `.plans/` directory.
- No extra docs beyond `README.md`, `ROADMAP.md` and `BACKLOG.md`; `DECISIONS.md` will be added deliberately later.
- Deferred work and ideas go in `BACKLOG.md` (short entries; remove them when done).

## Workflow

- Check `ROADMAP.md` first and claim an item (status + `in-progress` issue label) before starting it;
  never start an item another agent has claimed. Remove the item when its PR merges.
- Every GitHub issue uses `.github/ISSUE_TEMPLATE/task.md` (Problem, Solution, Impact, Flow, Things to take care of, Acceptance criteria, References); with `gh issue create`, pass a body file in that format.
- One branch and one pull request per phase/feature: `phase/<n>-<slug>` or `feat/<slug>`.
- Conventional commit messages (`feat:`, `fix:`, `test:`, `chore:`, `refactor:`), small and focused.
- Before a PR: `npm run check` green, e2e green, review done (see the agent team below).
- Pull requests are merged by the maintainer.

### Orchestration and delegation

- The lead agent owns the plan, task boundaries, integration, final checks, and PR handoff. Delegate
  bounded implementation, testing, and review tasks to subagents instead of doing every step alone.
- Give each subagent a self-contained assignment: goal, files it owns, constraints, acceptance tests,
  and expected report. Use separate worktrees for concurrent edits; never assign overlapping files.
- Choose the least costly capable model for each task: a fast model such as Luna for mechanical work
  and focused checks, a coding model such as Sol for ordinary implementation, and a stronger model
  only for difficult CDP design, debugging, or whole-branch review. Keep the lead's own work focused
  on decisions and integration.
- When Superpowers skills are available, inspect and use the relevant skills for brainstorming,
  planning, test-driven implementation, debugging, and review. Follow their instructions without
  replacing the repository's architecture, testing, or security rules. If unavailable, use the same
  plan → implement → verify → review loop directly.
- Integrate each subagent's result, resolve conflicting assumptions, and run the required checks on
  the combined branch. Review the staged diff for secrets, PII, and machine-specific paths before
  committing. Fix review findings and repeat the affected checks before opening the PR.

## Agent team (`.claude/agents/`)

| Agent        | Role                                                                                |
| ------------ | ----------------------------------------------------------------------------------- |
| `builder`    | Implements one task at a time, test-first, in an isolated worktree                  |
| `cdp-expert` | CDP/`chrome.debugger` spikes and review of `src/background/`; flags spec deviations |
| `tester`     | Owns test server, unit and e2e suites; runs them and reports evidence               |
| `reviewer`   | Readability, module boundaries, security and public-repo hygiene review             |

Phase loop: plan tasks → `builder` per task (independent tasks in parallel) → `tester` →
`reviewer` + `cdp-expert` in parallel → fixes → PR.
