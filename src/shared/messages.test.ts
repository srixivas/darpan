import { describe, expect, it } from "vitest";
import { isUiToBg, PORT_NAME } from "./messages";

describe("messages", () => {
  it("exposes the UI port name", () => expect(PORT_NAME).toBe("darpan-ui"));
  it("accepts a ping", () => expect(isUiToBg({ type: "ping" })).toBe(true));
  it.each([null, 1, "ping", {}, { type: "nope" }])("rejects %j", (v) =>
    expect(isUiToBg(v)).toBe(false),
  );
});
