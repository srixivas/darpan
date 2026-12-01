import { describe, expect, it } from "vitest";
import { isTrustedUiSender } from "./trusted-sender";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const BASE = `chrome-extension://${ID}/src/ui/`;

describe("isTrustedUiSender", () => {
  it("accepts the extension's own UI page", () => {
    expect(isTrustedUiSender({ id: ID, url: `${BASE}index.html` }, ID, BASE)).toBe(true);
  });
  it("rejects a wrong id", () => {
    expect(isTrustedUiSender({ id: "other", url: `${BASE}index.html` }, ID, BASE)).toBe(false);
  });
  it("rejects a missing url", () => {
    expect(isTrustedUiSender({ id: ID }, ID, BASE)).toBe(false);
  });
  it("rejects a url from another extension", () => {
    const url = "chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/src/ui/index.html";
    expect(isTrustedUiSender({ id: ID, url }, ID, BASE)).toBe(false);
  });
  it("rejects a different path of the same extension", () => {
    const url = `chrome-extension://${ID}/other/index.html`;
    expect(isTrustedUiSender({ id: ID, url }, ID, BASE)).toBe(false);
  });
  it("rejects a sibling path that shares the UI directory prefix", () => {
    const url = `chrome-extension://${ID}/src/ui-evil/index.html`;
    expect(isTrustedUiSender({ id: ID, url }, ID, BASE)).toBe(false);
  });
  it.each(["index.html", "popup.html", "sidepanel.html"])(
    "accepts %s with query and hash",
    (page) => {
      const url = `${BASE}${page}?surface=popup#x`;
      expect(isTrustedUiSender({ id: ID, url }, ID, BASE)).toBe(true);
    },
  );
  it.each(["evil.html", "popup.html.evil", "popupxhtml", "sub/popup.html", "popup.htm"])(
    "rejects sibling page %s under the UI directory",
    (page) => {
      expect(isTrustedUiSender({ id: ID, url: `${BASE}${page}` }, ID, BASE)).toBe(false);
    },
  );
});
