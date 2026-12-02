import { describe, expect, it, vi } from "vitest";
import { createMarkerSecret } from "./marker-secret";

function memory(initial?: string) {
  let value = initial;
  return {
    read: vi.fn(async () => value),
    write: vi.fn(async (v: string) => {
      value = v;
    }),
  };
}

describe("marker secret", () => {
  it("generates a 128-bit hex secret once and stores it", async () => {
    const store = memory();
    const secret = createMarkerSecret(store);
    expect(secret.peek()).toBeNull();
    const [a, b] = await Promise.all([secret.get(), secret.get()]);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(b).toBe(a);
    expect(secret.peek()).toBe(a);
    expect(store.write).toHaveBeenCalledTimes(1);
  });

  it("reuses the stored secret after a worker restart", async () => {
    const first = await createMarkerSecret(memory()).get();
    const again = createMarkerSecret(memory(first));
    expect(await again.get()).toBe(first);
  });

  it("ignores a malformed stored value", async () => {
    const store = memory("not hex");
    expect(await createMarkerSecret(store).get()).toMatch(/^[0-9a-f]{32}$/);
  });
});
