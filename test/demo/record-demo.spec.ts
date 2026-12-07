import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../e2e/fixtures";
import { queueItem, setToggle } from "../e2e/intercept-helpers";
import { openSurface } from "../e2e/surfaces-helpers";

const ROOT = path.resolve(import.meta.dirname, "../..");
const GIF = path.join(ROOT, ".github/assets/demo.gif");
const VIDEO_DIR = process.env.DARPAN_DEMO_VIDEO_DIR ?? path.join(ROOT, ".plans/launch");

// Composed frame: demo page | 1px divider | side panel, with a caption bar underneath (1280x800).
const HEIGHT = 744;
const PANEL_WIDTH = 400;
const PAGE_WIDTH = 1280 - PANEL_WIDTH - 1;
const CAPTION_HEIGHT = 56;

const beat = (page: Page, ms = 900) => page.waitForTimeout(ms);

/** Demo-only highlight ring around the element about to be clicked; it removes itself. */
async function ring(target: Locator, ms = 1500) {
  await target.scrollIntoViewIfNeeded();
  await target.evaluate((el, life) => {
    const r = document.createElement("div");
    r.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;border:4px solid #ff3b6b;
      border-radius:10px;box-shadow:0 0 14px 4px #ff3b6baa`;
    document.body.append(r);
    // Follow the element every frame so the ring stays on it if the layout shifts or scrolls.
    const end = performance.now() + life;
    const place = () => {
      const box = el.getBoundingClientRect();
      r.style.left = `${box.left - 6}px`;
      r.style.top = `${box.top - 6}px`;
      r.style.width = `${box.width + 12}px`;
      r.style.height = `${box.height + 12}px`;
      if (performance.now() < end && el.isConnected) requestAnimationFrame(place);
      else r.remove();
    };
    place();
  }, ms);
}

/** Scrolls every scrollable ancestor of the element to the top so its pane header is in view. */
async function scrollPaneToTop(target: Locator) {
  await target.evaluate((el) => {
    for (let node = el.parentElement; node; node = node.parentElement) node.scrollTop = 0;
  });
}

async function clickWithRing(target: Locator, lead = 600) {
  await ring(target, lead + 900);
  await target.page().waitForTimeout(lead);
  await target.click();
}

/** Replaces one editor line: click it, select the whole line and insert the new text. */
async function replaceLine(page: Page, editor: Locator, hasText: string, text: string) {
  const line = editor.locator(".cm-line").filter({ hasText }).first();
  await ring(line, 1400);
  await beat(page, 500);
  await line.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.insertText(text);
}

const CAPTION_HTML = `<body style="margin:0;height:${CAPTION_HEIGHT}px;display:flex;align-items:center;
  background:#0b1020;color:#fff;font:600 24px system-ui,sans-serif;padding:0 28px;box-sizing:border-box;overflow:hidden">
  <span id="cap"></span></body>`;

const DEMO_PAGE = `
  document.title = "Demo shop";
  document.body.innerHTML = \`
    <style>
      body { font: 18px system-ui, sans-serif; margin: 0; background: #f4f6fb; color: #1b2433; }
      header { background: #1b2433; color: #fff; padding: 22px 30px; font-size: 26px; }
      main { padding: 30px; }
      button { font: inherit; padding: 12px 20px; margin: 0 12px 12px 0; border: 0; border-radius: 8px;
               background: #3b6cf6; color: #fff; cursor: pointer; }
      pre { margin-top: 24px; padding: 24px; background: #fff; border-radius: 10px; font-size: 24px; min-height: 100px; }
    </style>
    <header>Demo shop (localhost test page)</header>
    <main>
      <button id="profile">Load profile</button>
      <button id="activity">Load activity</button>
      <button id="order">Place order</button>
      <pre id="out">Click a button to call the API.</pre>
    </main>\`;
  const out = document.getElementById("out");
  const show = async (r) => {
    const j = await r.json();
    out.textContent = j.bodyBase64 ? "Server received:\\n" + atob(j.bodyBase64) : "Server replied: " + j.path;
  };
  const call = (url, init) => {
    out.textContent = "Waiting for the server...";
    return fetch(url, init).then(show);
  };
  document.getElementById("profile").onclick = () => call("/echo?demo=profile");
  document.getElementById("activity").onclick = () => call("/echo?demo=activity");
  document.getElementById("order").onclick = () =>
    call("/echo?demo=order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ item: "notebook", quantity: 1 }),
    });
`;

test.describe("demo recording", () => {
  test.skip(!process.env.DARPAN_RECORD_DEMO, "run with npm run demo:record");

  test("record the scripted tour", async ({ context, server, extensionId }) => {
    const frames = await fs.mkdtemp(path.join(os.tmpdir(), "darpan-demo-"));
    const localUrl = server.url.replace("127.0.0.1", "localhost");

    // Requests are shown verbatim in the UI, so keep machine details out of the frames.
    await context.setExtraHTTPHeaders({
      "user-agent": "Darpan synthetic browser",
      "sec-ch-ua-platform": '"Synthetic"',
    });
    const target = await context.newPage();
    await target.setViewportSize({ width: PAGE_WIDTH, height: HEIGHT });
    await target.goto(`${localUrl}/page`);
    await target.evaluate(DEMO_PAGE);

    // Chrome's docked side panel is browser UI that cannot be screenshotted, so the same page runs
    // as a tab at side-panel width; like the docked panel it acts on the browser's active tab.
    const panel = await openSurface(context, extensionId, "sidepanel");
    await panel.setViewportSize({ width: PANEL_WIDTH, height: HEIGHT });
    const caption = await context.newPage();
    await caption.setViewportSize({ width: 1280, height: CAPTION_HEIGHT });
    await caption.setContent(CAPTION_HTML);
    await target.bringToFront();

    const say = (text: string) =>
      caption.evaluate((t) => void document.querySelector("#cap")?.replaceChildren(t), text);

    // Every tick captures the three pages together, with real timestamps for faithful playback.
    const shots: { n: string; at: number }[] = [];
    let recording = true;
    const started = Date.now();
    const loop = (async () => {
      while (recording) {
        const n = String(shots.length).padStart(5, "0");
        await Promise.all([
          target.screenshot({ path: path.join(frames, `a${n}.png`) }),
          panel.screenshot({ path: path.join(frames, `b${n}.png`) }),
          caption.screenshot({ path: path.join(frames, `c${n}.png`) }),
        ]);
        shots.push({ n, at: Date.now() - started });
      }
    })();

    await say("Attach the side panel to the page");
    await beat(target, 1000);
    await clickWithRing(panel.getByTestId("attach-this-tab"));
    await expect(panel.getByTestId("session-status")).toContainText("attached:");
    await beat(target, 800);

    await say("1 · Browse: every request lands in the panel");
    for (const id of ["profile", "activity"]) {
      await clickWithRing(target.locator(`#${id}`), 500);
      await expect(target.locator("#out")).toContainText(`demo=${id}`);
      await beat(target, 700);
    }
    await expect(panel.getByTestId("history-row")).toHaveCount(2);
    await beat(target, 1800);

    await say("2 · Metrics at a glance");
    await clickWithRing(panel.getByTestId("tab-dashboard"), 500);
    await expect(panel.getByTestId("dashboard")).toBeVisible();
    await beat(panel, 2400);

    await say("3 · Turn on intercept");
    await clickWithRing(panel.getByTestId("tab-intercept"), 500);
    await beat(panel, 600);
    await ring(panel.getByTestId("intercept-toggle"), 1500);
    await beat(panel, 600);
    await setToggle(panel, "intercept-toggle", true);
    await beat(panel, 1200);

    await say("4 · Place an order: the request pauses in the panel");
    await clickWithRing(target.locator("#order"), 500);
    await expect(queueItem(panel, "demo=order")).toHaveCount(1);
    await beat(panel, 1800);
    await queueItem(panel, "demo=order").click();
    await scrollPaneToTop(panel.getByTestId("raw-editor"));
    await beat(panel, 1800);

    await say("4 · Edit the body: quantity 1 becomes 25");
    const editor = panel.getByTestId("raw-editor");
    await replaceLine(panel, editor, '"quantity"', '{"item":"notebook","quantity":25}');
    await beat(panel, 2000);

    await say("5 · Forward: the page gets your edit");
    await clickWithRing(panel.getByTestId("forward-button"), 500);
    await expect(queueItem(panel, "demo=order")).toHaveCount(0);
    await setToggle(panel, "intercept-toggle", false);
    await expect(target.locator("#out")).toContainText('"quantity":25');
    expect(server.received.find((r) => r.path === "/echo?demo=order")?.body.toString()).toBe(
      '{"item":"notebook","quantity":25}',
    );
    await beat(target, 2200);

    await say("6 · Replay from Repeater with another quantity");
    await clickWithRing(panel.getByTestId("tab-history"), 500);
    const row = panel.getByTestId("history-row").filter({ hasText: "demo=order" }).first();
    await clickWithRing(row, 500);
    await beat(panel, 800);
    await clickWithRing(panel.getByTestId("send-to-repeater"), 500);
    await expect(panel.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
    await beat(panel, 800);
    await replaceLine(
      panel,
      panel.getByTestId("repeater-request-editor"),
      '"quantity"',
      '{"item":"notebook","quantity":99}',
    );
    await beat(panel, 1200);
    await clickWithRing(panel.getByTestId("repeater-send"), 500);
    await expect(panel.getByTestId("repeater-response")).toContainText("200");
    const orders = server.received.filter((r) => r.path === "/echo?demo=order");
    expect(orders.at(-1)?.body.toString()).toBe('{"item":"notebook","quantity":99}');
    await beat(panel, 2500);

    recording = false;
    await loop;

    // Concat demuxer with real per-frame durations keeps playback speed faithful.
    const list = async (prefix: string) => {
      const body = shots
        .map((s, i) => {
          const next = shots[i + 1]?.at ?? s.at + 500;
          return `file '${path.join(frames, `${prefix}${s.n}.png`)}'\nduration ${((next - s.at) / 1000).toFixed(3)}`;
        })
        .concat(`file '${path.join(frames, `${prefix}${shots.at(-1)?.n ?? ""}.png`)}'`)
        .join("\n");
      const file = path.join(frames, `${prefix}.txt`);
      await fs.writeFile(file, body);
      return ["-f", "concat", "-safe", "0", "-i", file];
    };
    const inputs = [...(await list("a")), ...(await list("b")), ...(await list("c"))];
    const stack = `[0:v]pad=${PAGE_WIDTH + 1}:${HEIGHT}:0:0:color=0x666666[l];[l][1:v]hstack[top];[top][2:v]vstack`;

    await fs.mkdir(VIDEO_DIR, { recursive: true });
    const ff = (args: string[]) =>
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, ...args], {
        stdio: "inherit",
      });
    ff([
      "-filter_complex",
      `${stack},fps=30,format=yuv420p`,
      "-c:v",
      "libx264",
      "-crf",
      "20",
      path.join(VIDEO_DIR, "demo.mp4"),
    ]);
    ff([
      "-filter_complex",
      `${stack},fps=12,scale=1100:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`,
      "-loop",
      "0",
      GIF,
    ]);
    await fs.rm(frames, { recursive: true, force: true });
  });
});
