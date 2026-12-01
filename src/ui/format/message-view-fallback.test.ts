import { describe, expect, it, vi } from "vitest";
import { bytesToBase64, utf8Encode } from "../../shared/http";

vi.mock("./pretty", () => ({
  prettyPrint: () => {
    throw new RangeError("Invalid string length");
  },
}));

describe("buildMessageView with a throwing formatter", () => {
  it("falls back to the raw text", async () => {
    const { buildMessageView } = await import("./message-view");
    const v = buildMessageView({
      kind: "response",
      message: {
        status: 200,
        statusText: "OK",
        httpVersion: "HTTP/1.1",
        headers: [{ name: "Content-Type", value: "text/html" }],
        body: { base64: bytesToBase64(utf8Encode("<a>x</a>")) },
      },
    });
    expect(v.body("pretty")).toBe("<a>x</a>");
  });
});
