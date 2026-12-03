import type { BrowserContext, Page } from "@playwright/test";

export type PortMessage = { type: string; size: number };

type Recorded = { __bgMessages?: PortMessage[] };

/**
 * Opens the Darpan UI with every message the service worker sends it recorded (type and
 * serialized size), so a test can assert how much crosses the port, not just what shows on screen.
 */
export async function openMeasuredUi(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as Recorded;
    w.__bgMessages = [];
    const connect = chrome.runtime.connect.bind(chrome.runtime);
    chrome.runtime.connect = ((...args: Parameters<typeof chrome.runtime.connect>) => {
      const port = connect(...args);
      const add = port.onMessage.addListener.bind(port.onMessage);
      port.onMessage.addListener = (listener) =>
        add((msg: unknown, p: chrome.runtime.Port) => {
          const type = (msg as { type?: string }).type ?? "?";
          w.__bgMessages?.push({ type, size: JSON.stringify(msg).length });
          listener(msg, p);
        });
      return port;
    }) as typeof chrome.runtime.connect;
  });
  await page.goto(`chrome-extension://${extensionId}/src/ui/index.html`);
  return page;
}

/** Every recorded message so far. */
export function portMessages(ui: Page): Promise<PortMessage[]> {
  return ui.evaluate(() => (window as unknown as Recorded).__bgMessages ?? []);
}

/**
 * Starts `count` POST fetches of `bodyChars` characters each (not awaited: they may be paused),
 * named `?n=0` ... `?n=<count-1>`. The body is lines of 100 characters so the editor can show it.
 */
export async function startBurst(
  page: Page,
  path: string,
  count: number,
  bodyChars: number,
): Promise<void> {
  await page.evaluate(
    ([p, n, chars]) => {
      const line = "x".repeat(99) + "\n";
      const body = line.repeat(Math.ceil(chars / line.length)).slice(0, chars);
      for (let i = 0; i < n; i++)
        void fetch(`${p}?n=${i}`, { method: "POST", body }).catch(() => 0);
    },
    [path, count, bodyChars] as const,
  );
}
