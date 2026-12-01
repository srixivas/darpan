# Manual checks

Playwright cannot click browser chrome or observe real popup and panel lifecycles. Run this
checklist before a release, in a normal (non-automated) Chrome with the unpacked extension loaded.

## Toolbar icon click (Settings, "Toolbar icon click")

- [ ] Popup mode: clicking the toolbar icon opens the popup.
- [ ] Side panel mode: clicking the icon opens the side panel and no popup appears.
- [ ] Dashboard mode: clicking the icon opens the dashboard in a tab and no popup or panel appears.
- [ ] Switching mode takes effect immediately, and again after restarting the browser.

## Popup

- [ ] The popup fits without scrolling sideways and scrolls vertically when the queue is long.
- [ ] Clicking elsewhere closes the popup. Requests paused at that moment stay paused if another
      Darpan page is open, and are released about 1.5 seconds after the last one closes.
- [ ] Turning on "Intercept requests" in the popup opens the side panel, and the popup closing
      afterwards does not release the queue.
- [ ] Clicking a recent request opens the side panel on that request's detail.

## Side panel

- [ ] The panel stays open and keeps its state while switching between tabs.
- [ ] After switching tabs the panel offers "Switch" and never re-attaches on its own.
- [ ] With a browser-internal or new-tab page active, the panel names the tab it is attached to.
- [ ] Resizing the panel from narrow to wide switches layouts and keeps the selection.
- [ ] Closing the panel disconnects it (intercepts are released once no Darpan page remains).

## Incognito

- [ ] With "Allow in Incognito" enabled, attaching and intercepting work in an incognito window.
- [ ] Without it, the extension does not appear in incognito windows.
