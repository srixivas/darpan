import { describe, expect, it } from "vitest";
import { PROMPT_BYTE_CAP } from "./prompt";
import { checkOutgoing, maskedNotice, remaskEdited } from "./edit";

describe("remaskEdited", () => {
  it("leaves text without new secrets byte for byte unchanged", () => {
    const t = "GET https://example.com/a?q=1\nCookie: sid=<secret-1>\n\nhello <secret-2>";
    expect(remaskEdited(t)).toEqual({ text: t, masked: 0 });
  });

  it("masks a pasted bearer token, header value and JSON field", () => {
    const t = [
      "Authorization: Bearer abcdef123456.xyz",
      "X-Api-Key: plainkeyvalue",
      '{"password":"hunter2","note":"fine"}',
    ].join("\n");
    const r = remaskEdited(t);
    expect(r.text).not.toMatch(/abcdef123456|plainkeyvalue|hunter2/);
    expect(r.text).toContain('"note":"fine"');
    expect(r.masked).toBe(3);
  });

  it("numbers new placeholders after the existing ones and reuses one per value", () => {
    const r = remaskEdited("a <secret-7>\n?token=samevalue1&x=1\nfoo?token=samevalue1");
    expect(r.text).toContain("token=<secret-8>&x=1");
    expect(r.text).toContain("foo?token=<secret-8>");
    expect(r.masked).toBe(1);
  });

  it.each([
    ["  Authorization: Bearer abc", "abc"],
    ["> Cookie: sid=abc123; theme=dark", "abc123"],
    ["Authorization : Bearer abc", "abc"],
    ["password=hunter2&user=bob", "hunter2"],
    ['"api_key": 123456789', "123456789"],
    ["{'password':'hunter2'}", "hunter2"],
  ])("masks %j", (line, raw) => {
    const r = remaskEdited(line);
    expect(r.text).not.toContain(raw);
    expect(r.masked).toBeGreaterThan(0);
  });

  it("keeps surrounding structure when masking pasted forms", () => {
    expect(remaskEdited("password=hunter2&user=bob").text).toBe("password=<secret-1>&user=bob");
    expect(remaskEdited("  Authorization: Bearer abc").text).toBe(
      "  Authorization: Bearer <secret-1>",
    );
    expect(remaskEdited("{'password':'hunter2'}").text).toBe("{'password':'<secret-1>'}");
    expect(remaskEdited('"api_key": 123456789').text).toBe('"api_key": <secret-1>');
  });

  it("is stable: masking its own output changes nothing", () => {
    const once = remaskEdited("Cookie: sid=abcdefgh12345678\nsk-abcdefghijklmnopqrstuv").text;
    expect(remaskEdited(once)).toEqual({ text: once, masked: 0 });
  });
});

describe("checkOutgoing", () => {
  it("rejects empty text and text over the byte cap, counting UTF-8 bytes", () => {
    expect(checkOutgoing("  \n").ok).toBe(false);
    expect(checkOutgoing("a".repeat(PROMPT_BYTE_CAP)).ok).toBe(true);
    expect(checkOutgoing("a".repeat(PROMPT_BYTE_CAP + 1)).ok).toBe(false);
    const wide = checkOutgoing("é".repeat(PROMPT_BYTE_CAP / 2 + 1));
    expect(wide.ok).toBe(false);
    expect(wide.bytes).toBe(PROMPT_BYTE_CAP + 2);
  });

  it("words the masked notice", () => {
    expect(maskedNotice(2)).toContain("2 value(s) looked like secrets and were masked");
  });
});
