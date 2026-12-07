import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { test, expect, attachTo } from "../e2e/fixtures";
import { queueItem, setToggle } from "../e2e/intercept-helpers";

const ROOT = path.resolve(import.meta.dirname, "../..");
const GIF = path.join(ROOT, ".github/assets/demo.gif");
const VIDEO_DIR = process.env.DARPAN_DEMO_VIDEO_DIR ?? path.join(ROOT, ".plans/launch");
const SIZE = { width: 1280, height: 800 };

const beat = (page: Page, ms = 900) => page.waitForTimeout(ms);

/** Replaces one editor line: click it, select the whole line and insert the new text. */
async function replaceLine(page: Page, editor: Locator, hasText: string, text: string) {
  await editor.locator(".cm-line").filter({ hasText }).first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.insertText(text);
}

const DEMO_PAGE = `
  document.title = "Demo shop";
  document.body.innerHTML = \`
    <style>
      body { font: 18px system-ui, sans-serif; margin: 0; background: #f4f6fb; color: #1b2433; }
      header { background: #1b2433; color: #fff; padding: 22px 40px; font-size: 26px; }
      main { padding: 40px; }
      button { font: inherit; padding: 12px 22px; margin-right: 14px; border: 0; border-radius: 8px;
               background: #3b6cf6; color: #fff; cursor: pointer; }
      pre { margin-top: 36px; padding: 24px; background: #fff; border-radius: 10px; font-size: 22px; min-height: 90px; }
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
  document.getElementById("profile").onclick = () => fetch("/echo?demo=profile").then(show);
  document.getElementById("activity").onclick = () => fetch("/echo?demo=activity").then(show);
  document.getElementById("order").onclick = () => {
    window.__order = fetch("/echo?demo=order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ item: "notebook", quantity: 1 }),
    }).then(show);
  };
`;

test.describe("demo recording", () => {
  test.skip(!process.env.DARPAN_RECORD_DEMO, "run with npm run demo:record");

  test("record the scripted tour", async ({ context, server, openUi }) => {
    const frames = await fs.mkdtemp(path.join(os.tmpdir(), "darpan-demo-"));
    const localUrl = server.url.replace("127.0.0.1", "localhost");

    // Requests are shown verbatim in the UI, so keep machine details out of the frames.
    await context.setExtraHTTPHeaders({
      "user-agent": "Darpan synthetic browser",
      "sec-ch-ua-platform": '"Synthetic"',
    });
    const target = await context.newPage();
    await target.setViewportSize(SIZE);
    await target.goto(`${localUrl}/page`);
    await target.evaluate(DEMO_PAGE);
    const ui = await openUi();
    await ui.setViewportSize(SIZE);

    // Screenshot whichever page is in front, with real timestamps, so one video can follow the
    // tour across the extension page and the target page (Playwright videos are per page).
    let current: Page = ui;
    const shots: { file: string; at: number }[] = [];
    let recording = true;
    const started = Date.now();
    const loop = (async () => {
      while (recording) {
        const file = path.join(frames, `f${String(shots.length).padStart(5, "0")}.png`);
        await current.screenshot({ path: file });
        shots.push({ file, at: Date.now() - started });
      }
    })();
    const show = async (page: Page) => {
      await page.bringToFront();
      current = page;
    };

    await attachTo(ui, target);
    await beat(ui, 1500);

    await show(target);
    await beat(target);
    for (const id of ["profile", "activity"]) {
      await target.locator(`#${id}`).click();
      await expect(target.locator("#out")).toContainText(`demo=${id}`);
      await beat(target, 1000);
    }
    await show(ui);
    await expect(ui.getByTestId("history-row")).not.toHaveCount(0);
    await beat(ui, 1500);
    await ui.getByTestId("history-row").filter({ hasText: "demo=activity" }).first().click();
    await beat(ui, 2000);

    await ui.getByTestId("tab-intercept").click();
    await ui.getByTestId("intercept-toggle").check();
    await beat(ui, 1200);
    await show(target);
    await target.locator("#order").click();
    await beat(target, 1200);
    await show(ui);
    await expect(queueItem(ui, "demo=order")).toHaveCount(1);
    await queueItem(ui, "demo=order").click();
    await beat(ui, 1500);
    const editor = ui.getByTestId("raw-editor");
    await replaceLine(ui, editor, '"quantity"', '{"item":"notebook","quantity":25}');
    await beat(ui, 2000);
    await ui.getByTestId("forward-button").click();
    await expect(queueItem(ui, "demo=order")).toHaveCount(0);
    await setToggle(ui, "intercept-toggle", false);
    await show(target);
    await expect(target.locator("#out")).toContainText('"quantity":25');
    expect(server.received.find((r) => r.path === "/echo?demo=order")?.body.toString()).toBe(
      '{"item":"notebook","quantity":25}',
    );
    await beat(target, 2500);

    await show(ui);
    await ui.getByTestId("tab-history").click();
    await ui.getByTestId("history-row").filter({ hasText: "demo=order" }).first().click();
    await beat(ui, 1200);
    await ui.getByTestId("send-to-repeater").click();
    await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
    await beat(ui, 1500);
    await replaceLine(
      ui,
      ui.getByTestId("repeater-request-editor"),
      '"quantity"',
      '{"item":"notebook","quantity":99}',
    );
    await beat(ui, 1500);
    await ui.getByTestId("repeater-send").click();
    await expect(ui.getByTestId("repeater-response")).toContainText("200");
    const orders = server.received.filter((r) => r.path === "/echo?demo=order");
    expect(orders.at(-1)?.body.toString()).toBe('{"item":"notebook","quantity":99}');
    await beat(ui, 3500);

    recording = false;
    await loop;

    // Concat demuxer with real per-frame durations keeps playback speed faithful.
    const list = shots
      .map((s, i) => {
        const next = shots[i + 1]?.at ?? s.at + 500;
        return `file '${s.file}'\nduration ${((next - s.at) / 1000).toFixed(3)}`;
      })
      .concat(`file '${shots.at(-1)?.file ?? ""}'`)
      .join("\n");
    const listFile = path.join(frames, "frames.txt");
    await fs.writeFile(listFile, list);

    await fs.mkdir(VIDEO_DIR, { recursive: true });
    const ff = (args: string[]) =>
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" });
    const input = ["-f", "concat", "-safe", "0", "-i", listFile];
    ff([
      ...input,
      "-vf",
      "fps=30,format=yuv420p",
      "-c:v",
      "libx264",
      "-crf",
      "20",
      path.join(VIDEO_DIR, "demo.mp4"),
    ]);
    ff([
      ...input,
      "-vf",
      "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
      "-loop",
      "0",
      GIF,
    ]);
    await fs.rm(frames, { recursive: true, force: true });
  });
});
