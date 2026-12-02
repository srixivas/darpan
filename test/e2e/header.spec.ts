import { test, expect } from "./fixtures";

// 1280 and 640 use the wide layout; 420 and 360 collapse to the narrow one.
const WIDTHS = [1280, 640, 420, 360];

for (const width of WIDTHS) {
  test(`header fits at ${width}px and keeps the connection status visible`, async ({ openUi }) => {
    const page = await openUi();
    await page.setViewportSize({ width, height: 720 });
    const status = page.getByTestId("bg-status");
    await expect(status).toContainText("connected");

    const header = page.locator(".app-header");
    const { scrollWidth, clientWidth } = await header.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);

    const boxes = await header.locator("> *").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { right: r.right, left: r.left };
      }),
    );
    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
    }

    const statusBox = await status.boundingBox();
    if (!statusBox) throw new Error("bg-status has no box");
    expect(statusBox.x).toBeGreaterThanOrEqual(0);
    expect(statusBox.x + statusBox.width).toBeLessThanOrEqual(width);
  });
}
