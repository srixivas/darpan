<p align="center">
  <img src="docs/assets/darpan-hero.png" alt="Darpan mirror emblem" width="320">
</p>

<h1 align="center">Darpan</h1>

<p align="center"><em>A mirror for browser traffic.</em></p>

<p align="center"><strong>Intercept, edit and replay HTTP inside Chrome — no proxy, no CA certificate.</strong></p>

<p align="center">
  <a href="https://github.com/srixivas/darpan/actions/workflows/ci.yml"><img src="https://github.com/srixivas/darpan/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://chromewebstore.google.com/detail/darpan/bfookpiefgpoonbbpaebaegobnjieakb"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-install-4285F4?logo=googlechrome&logoColor=white" alt="Get Darpan on the Chrome Web Store"></a>
</p>

- **No proxy, no certificate.** Chrome sends every request itself, so its TLS fingerprint, cookies and connections are untouched.
- **Pause, edit, forward.** Hold requests and responses, rewrite the raw message, then forward or drop.
- **Repeater and copy as curl.** Resend edited requests; credentials are redacted by default.
- **Private by design.** No telemetry, and no network calls of its own unless you turn on Ask AI; traffic stays in your browser. See [Privacy](#privacy).

![Darpan demo](.github/assets/demo.gif)

## Install

1. **Chrome Web Store (recommended):** [add Darpan to Chrome](https://chromewebstore.google.com/detail/darpan/bfookpiefgpoonbbpaebaegobnjieakb).
2. **GitHub release zip:** download the latest `darpan-vX.Y.Z.zip` from [Releases](https://github.com/srixivas/darpan/releases) and follow [the steps below](#-releases).
3. **Build from source:** `npm ci && npm run build`, then load `dist/` unpacked. See [Install, from source](#-install-from-source).

Darpan is for authorized testing only; read Responsible use below.

## ✨ What it does

- **HTTP history** of the tab you attach to, including its iframes, workers and service worker.
- **Intercept requests** before they leave Chrome: edit the raw message, then forward or drop.
- **Intercept responses** and rewrite status, headers and body before the page sees them.
- **Scope rules** (methods, resource types, URL patterns) decide what gets paused.
- **Copy as curl** from History, Intercept or Repeater. Credentials (Authorization, cookies, token headers and query params) are redacted unless you tick "include secrets".
- **Three surfaces**: toolbar popup, side panel and a full dashboard tab, all in sync.

The workflow takes inspiration from Postman's request workbench and the traffic inspection tools in Burp Suite and Caido. Darpan has its own interface and uses Chrome's network stack directly.

Darpan is not affiliated with or endorsed by Postman, PortSwigger (Burp Suite), Caido or Google. Product names are used only to describe compatibility and inspiration; Chrome is a trademark of Google LLC.

## 🪞 The name

**Darpan** is rooted in Sanskrit; the word means _mirror_.

Darpan holds a mirror up to the browser. Every request and response the page makes is reflected back to you as it happens, exactly as the browser's own network stack sees it. You can look closely at the reflection, pause it, change it, and send it on, all without stepping outside the browser and without proxies or certificates.

## 🪞 Why no proxy, no certificates

Darpan never sits on the wire: Chrome sends every request itself, so its TLS fingerprint, HTTP/2 behaviour, cookies and connections stay exactly as the site would see them. It works above TLS through `chrome.debugger` and the Chrome DevTools Protocol (CDP), so there is no certificate to install and no proxy to configure.

```text
 Proxy (Burp, mitmproxy)                     Darpan

 browser <--TLS #1--> proxy <--TLS #2--> server      browser (Chrome's own TLS) <--------> server
                        |                              |
              new handshake, new                       +-- Darpan watches and pauses here,
              fingerprint, CA cert                         inside Chrome, via CDP
                                                           (above TLS, same connection)
```

## 🚀 Install, from source

Requires Node 22 or newer.

```sh
npm ci && npm run build
```

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/` folder.
3. Pin the Darpan icon to the toolbar.

> Prefer a ready-made build? See [Releases](#-releases).

### 📦 Releases

Install in 60 seconds from the [Releases](https://github.com/srixivas/darpan/releases) page:

- ⬇️ **Download & unzip**: Grab the latest `darpan-vX.Y.Z.zip` and unzip it into a folder you'll keep (Chrome runs directly from this folder).
- 🔐 **Verify _(optional)_**: `shasum -a 256 -c darpan-vX.Y.Z.zip.sha256`
- 🧩 **Enable Developer Mode**: Open `chrome://extensions` in Chrome and flip **Developer mode** **ON** (top-right).
- 📂 **Load the extension**: Click **Load unpacked** and pick the unzipped folder (the one containing `manifest.json`).
- 📌 **Pin & go**: Pin **Darpan** to your Chrome toolbar, open a tab you're authorized to test, click the icon, and hit **Attach**!

Maintainers: `npm version minor && git push --follow-tags`. The version script syncs `manifest.json`, and the pushed `v*` tag runs CI, builds and publishes the release. `npm run package` builds the same zip locally (needs the `zip` CLI).

## 🧭 Tour

Open the page you want to test, click the Darpan icon, and attach to that tab. Chrome shows its "started debugging this browser" bar while Darpan is attached.

The screenshots below come from one repeatable Playwright run against the local test server. Each
request and body is synthetic; the popup, side panel and dashboard show the same attached tab.

### Popup

A quick view: attach with one click, toggle interception, forward or drop paused requests, and see the last 20 requests. Picking a recent request opens it in the side panel.

<p align="center"><img src="docs/assets/screenshot-popup.png" alt="Darpan popup showing the attached test tab and one paused synthetic request" width="600"></p>

### Side panel

The same app, narrow, so it sits next to the site you are testing. It never switches tabs on its own; when you change tabs it offers a "Switch" button instead.

```text
┌──────────────────────┬──────────────┐
│                      │ Darpan       │
│  the site you test   │ History      │
│                      │ Intercept    │
│                      │ queue + edit │
└──────────────────────┴──────────────┘
```

<p align="center"><img src="docs/assets/screenshot-sidepanel.png" alt="Darpan side panel in its narrow layout with the same tab's HTTP history" width="400"></p>

### Dashboard and History

The dashboard is the full-width version in a browser tab. Its overview charts request rate, status classes, hosts, methods and MIME types. **History** lists every request with method, host, path, status, length, MIME type and timing. Click a row to open its request and response as raw, pretty or hex.

<p align="center"><img src="docs/assets/screenshot-overview.png" alt="Darpan dashboard overview with request totals and synthetic traffic charts" width="960"></p>

<p align="center"><img src="docs/assets/screenshot-dashboard.png" alt="Darpan dashboard showing synthetic JSON and POST requests in HTTP history" width="960"></p>

### Intercept

Turn on **Intercept requests** and matching requests pause in a queue.

- Select an item and edit the raw HTTP message in the editor, then **Forward** or **Drop**.
- Tick **Intercept response to this request** (or use **Forward + intercept response**) to also catch that request's response and edit it.
- Turn on **Intercept responses** to pause every matching response. A compressed response (gzip, br, zstd) is not read until you press **Load body**, or unless you marked it: loading reads the whole decoded body into Darpan. Forwarded unedited it still reaches the page untouched; if you edit the body it is sent decoded with `Content-Encoding` removed and `Content-Length` set. A body over 10 MB is shown as too large to edit and passes through unchanged.
- The queue has bulk actions: forward or drop the selected items, or everything matching the filter. Bulk actions ask for confirmation and let you choose between your edits and the originals.
- **Copy as curl** gives you the current message as a curl command, with credentials redacted by default; tick "include secrets" to keep them for that one copy.
- Open **Scope** to limit interception by method, type and URL.

<p align="center"><img src="docs/assets/screenshot-intercept.png" alt="Darpan intercept tab with one paused POST request selected for editing" width="960"></p>

```mermaid
sequenceDiagram
    participant P as Page
    participant C as Chrome
    participant D as Darpan queue
    participant S as Server
    P->>C: fetch()
    C->>D: Fetch.requestPaused
    Note over D: you edit the raw request
    D->>C: Fetch.continueRequest
    C->>S: request (Chrome's own TLS)
    S->>C: response
    opt response stage enabled
        C->>D: Fetch.requestPaused (response)
        Note over D: you edit status, headers, body
        D->>C: Fetch.fulfillRequest
    end
    C->>P: response
```

### Settings

Choose what clicking the toolbar icon opens: the popup, the side panel or the dashboard. The setting is kept across browser restarts.

### Repeater

Send a request from History to Repeater, edit it, then send it through Chrome and inspect the response. Repeater keeps a small request history so you can revisit earlier sends.

<p align="center"><img src="docs/assets/screenshot-repeater.png" alt="Darpan Repeater showing a synthetic POST request and its JSON response" width="960"></p>

## ⌨️ Keyboard shortcuts

In Intercept. Press `?` to see this list inside Darpan. On macOS use <kbd>⌘</kbd>, elsewhere <kbd>Ctrl</kbd>.

| Keys                                                    | Action                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| <kbd>⌘/Ctrl</kbd> + <kbd>Enter</kbd>                    | Forward the selected item                                            |
| <kbd>⌘/Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Enter</kbd> | Forward and intercept its response                                   |
| <kbd>⌘/Ctrl</kbd> + <kbd>D</kbd>                        | Drop the selected item                                               |
| <kbd>F</kbd> / <kbd>D</kbd> / <kbd>R</kbd>              | Forward / drop / forward and intercept response (queue list focused) |
| <kbd>↑</kbd> <kbd>↓</kbd>                               | Move through the queue                                               |
| <kbd>?</kbd>                                            | Show or hide the shortcut list                                       |
| <kbd>Esc</kbd>                                          | Close the sheet or detail view                                       |

## 🏗️ Architecture

```mermaid
flowchart LR
    subgraph EP["Extension pages"]
        PU["Popup"]
        SP["Side panel"]
        DB["Dashboard"]
    end
    subgraph SW["Service worker"]
        HUB["UI port hub"]
        IB["Intercept binding + engine"]
        SM["Session manager"]
        CC["Capture collector"]
        CW["CDP wrapper"]
    end
    subgraph CH["Chrome"]
        DBG["chrome.debugger"]
        CDP["CDP: Network, Fetch, Target"]
        TAB["Attached tab, iframes, workers, service worker"]
        NET["Chrome's own network stack"]
    end
    PU & SP & DB <-->|"typed port: hello, UiToBg, BgToUi"| HUB
    HUB --> IB
    HUB --> SM
    SM --> CC
    IB --> CW
    SM --> CW
    CC --> CW
    CW --> DBG --> CDP --> TAB
    TAB --> NET
```

## 🛡️ Safety: paused requests never hang

A paused request holds up a real page, so Darpan always lets go.

- **No Darpan surface open:** when the last popup, side panel or dashboard closes, Darpan waits 1.5 seconds, releases every paused request and turns the engine off. Your intercept setting is kept, and reopening a surface resumes it. The grace period covers handoffs such as the popup opening the side panel.
- **Service worker restart:** Chrome can restart the extension's service worker at any time. On restart Darpan recovers by releasing whatever was paused, so no page is left waiting.

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Pausing: surface open, intercept on
    Pausing --> Grace: last surface closes
    Grace --> Pausing: a surface reconnects within 1.5 s
    Grace --> Released: 1.5 s elapsed
    Released --> Pausing: surface reopens, setting kept
    Pausing --> Recovering: service worker restarts
    Recovering --> Pausing: pauses released, engine resumes
```

## 🔐 Permissions

| Permission         | Why                                                          |
| ------------------ | ------------------------------------------------------------ |
| `debugger`         | Attach to a tab and talk CDP; the core of the extension.     |
| `storage`          | Remember your settings, such as the icon click behaviour.    |
| `tabs`             | List tabs to attach to and show the active tab's title/URL.  |
| `unlimitedStorage` | Room for captured history without hitting the default quota. |
| `sidePanel`        | Show Darpan beside the page.                                 |

No host permissions at install. Ask AI, when you turn it on, requests access to the one provider you choose; otherwise Darpan makes no network calls of its own.

## ⚠️ Known limitations

- **Some headers can't be overridden.** CDP rejects edits to `Host` and `Content-Length`, and ignores `Sec-Fetch-Site`.
- **HTTP/2 framing and connection behaviour are Chrome's own**, by design; Darpan edits messages, not frames.
- **WebSockets aren't covered yet.**
- **The "started debugging this browser" bar** shows while attached. Chrome's `--silent-debugger-extension-api` flag hides it; that flag is intended for automated test environments.
- **Pages with anti-debugger checks** may notice the debugger or behave differently.
- **Streaming responses can't be held.** Forwarding an unedited held stream drops it.
- **`Location` edits on 3xx responses are ignored** unless the status code changes too.
- **History is in memory only** and is lost when the service worker restarts.

## 🧪 Development

```sh
npm run dev       # rebuild on change
npm run check     # typecheck, lint, unit tests, build
npm run test      # unit tests (vitest)
npm run test:e2e  # build, then Playwright with the real extension
npm run capture:readme  # rebuild and refresh the synthetic README screenshots
```

- `src/background/`: service worker, CDP wrapper and sessions, capture and intercept engines.
- `src/shared/`: pure types and logic shared by both sides, with no `chrome.*` or DOM.
- `src/ui/`: Preact app for the popup, side panel and dashboard.
- `test/`: e2e specs and a local test server.

Read [AGENTS.md](AGENTS.md) for the conventions. [test/e2e/MANUAL.md](test/e2e/MANUAL.md) lists what automation can't check.

## 🗺️ Roadmap

See [BACKLOG.md](BACKLOG.md). Highlights: a Repeater, themes (including a mirror-glass skin called "Mirror Hall"), persistent history and export, and WebSocket frames.

## ⚖️ Responsible use

Darpan is for authorized security testing and debugging only.

- Use it only on systems you own, or where you have written permission and an agreed scope. You are responsible for following the law and the rules of any engagement.
- Captured traffic can contain credentials and personal data. Treat it as sensitive: the Credentials panel masks values by default, and you should redact secrets before sharing anything you copy or export.
- Darpan has no telemetry and makes no network calls of its own unless you turn on Ask AI. Captured history stays in your browser.
- Do not use Darpan to target systems you are not authorized to test. Issues and pull requests that ask for help doing so will be closed.

Report vulnerabilities in Darpan itself through the process in [SECURITY.md](SECURITY.md).

## Privacy

Darpan does not collect, sell, or transmit user data.

- **Local-only storage**: Captured HTTP history, intercept rules, repeater tabs, and settings are stored locally in your browser (`IndexedDB` and `chrome.storage`).
- **No external network calls unless you opt in**: Darpan includes no analytics, tracking, or telemetry, and makes no network requests of its own except through the optional AI assist plugin. That plugin is off by default; once you turn it on for one provider (Anthropic, OpenAI, Gemini, OpenRouter (a third party that forwards your prompt to a model provider it selects), or a local OpenAI-compatible server on `localhost` or `127.0.0.1`, where requests stay on your machine), it sends a redacted prompt you have previewed to that provider only, and only when you click Send. All inspected or replayed requests run strictly through Chrome's own network stack on tabs you explicitly attach.
- **Redaction on copy and export**: Credentials (Authorization, cookies, token headers and query params) are redacted by default when you copy as curl or export; you must opt in to include secrets.
- **No remote code**: All extension scripts and assets are bundled locally in the extension package.
- **User control**: You can clear stored history and extension data at any time from the UI or Chrome's extension storage settings.

## 📄 License

Apache License 2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE) and `THIRD_PARTY_NOTICES.txt` (bundled in every build). The logo and icons are original project artwork generated with an AI image tool and released under the project license. Contributions need a DCO sign-off; see [CONTRIBUTING.md](CONTRIBUTING.md).
