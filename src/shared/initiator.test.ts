import { describe, expect, it } from "vitest";
import { formatInitiatorSummary, normalizeInitiator, type RequestInitiator } from "./initiator";

describe("normalizeInitiator", () => {
  it("returns undefined for non-object inputs", () => {
    expect(normalizeInitiator(undefined)).toBeUndefined();
    expect(normalizeInitiator(null)).toBeUndefined();
    expect(normalizeInitiator("script")).toBeUndefined();
    expect(normalizeInitiator(42)).toBeUndefined();
  });

  it("normalizes a CDP script initiator with stack frames and parent stack", () => {
    const normalized = normalizeInitiator(
      {
        type: "script",
        stack: {
          callFrames: [
            {
              functionName: "sendFetch",
              scriptId: "1",
              url: "https://example.com/app.js",
              lineNumber: 9,
              columnNumber: 4,
            },
          ],
          parent: {
            callFrames: [
              {
                functionName: "",
                scriptId: "2",
                url: "https://example.com/boot.js",
                lineNumber: 0,
                columnNumber: 0,
              },
            ],
          },
        },
      },
      true,
    );

    expect(normalized).toEqual({
      type: "script",
      hasUserGesture: true,
      frames: [
        {
          functionName: "sendFetch",
          url: "https://example.com/app.js",
          lineNumber: 9,
          columnNumber: 4,
        },
        {
          url: "https://example.com/boot.js",
          lineNumber: 0,
          columnNumber: 0,
        },
      ],
    });
  });

  it("falls back unknown type to other and drops invalid line/column numbers", () => {
    const normalized = normalizeInitiator({
      type: "unknown-kind",
      url: "https://example.com/page.html",
      lineNumber: -1,
      columnNumber: Number.NaN,
    });
    expect(normalized).toEqual({
      type: "other",
      url: "https://example.com/page.html",
      hasUserGesture: false,
    });
  });

  it("caps url, functionName, frames count, and strips control characters", () => {
    const longUrl = `https://example.com/${"a".repeat(3000)}`;
    const longFn = `fn\u0000\u001f${"b".repeat(200)}`;
    const callFrames = Array.from({ length: 25 }, (_, i) => ({
      functionName: longFn,
      url: longUrl,
      lineNumber: i,
      columnNumber: i + 1,
    }));
    const normalized = normalizeInitiator({
      type: "script",
      url: `https://example.com/\u0007path`,
      stack: { callFrames },
    });

    expect(normalized?.url).toBe("https://example.com/path");
    expect(normalized?.frames).toHaveLength(16);
    expect(normalized?.frames?.[0]?.url.length).toBe(2048);
    expect(normalized?.frames?.[0]?.functionName?.length).toBe(128);
    expect(normalized?.frames?.[0]?.functionName?.startsWith("fnb")).toBe(true);
  });

  it("normalizes -0 lineNumber and columnNumber to +0", () => {
    const normalized = normalizeInitiator({
      type: "script",
      lineNumber: -0,
      columnNumber: -0,
      frames: [{ url: "https://example.com/a.js", lineNumber: -0, columnNumber: -0 }],
    });
    expect(Object.is(normalized?.lineNumber, 0)).toBe(true);
    expect(Object.is(normalized?.columnNumber, 0)).toBe(true);
    expect(Object.is(normalized?.frames?.[0]?.lineNumber, 0)).toBe(true);
    expect(Object.is(normalized?.frames?.[0]?.columnNumber, 0)).toBe(true);
  });

  it("strips C1 controls, line/paragraph separators, BiDi controls, and trailing lone high surrogates", () => {
    const dirty =
      "https://example.com/\u0080\u009f\u061c\u200e\u200f\u2028\u2029\u202a\u202e\u2066\u2069ok";
    const loneSurrogateAtCap = `${"x".repeat(127)}\ud800\udc00`;
    const normalized = normalizeInitiator({
      type: "script",
      url: dirty,
      frames: [{ functionName: loneSurrogateAtCap, url: "https://example.com/a.js" }],
    });
    expect(normalized?.url).toBe("https://example.com/ok");
    expect(normalized?.frames?.[0]?.functionName).toBe("x".repeat(127));
  });

  it("caps sanitizeText scan iterations on large control-char inputs", () => {
    const hugeControlPrefix = "\u0000".repeat(20_000) + "after";
    const normalized = normalizeInitiator({
      type: "parser",
      url: hugeControlPrefix,
    });
    expect(normalized?.url).toBeUndefined();
  });

  it("caps parent stack chain depth at 32 and caps invalid callFrames scans", () => {
    let deep: Record<string, unknown> = {
      callFrames: [{ url: "https://example.com/deep.js", lineNumber: 1, columnNumber: 1 }],
    };
    for (let i = 0; i < 35; i++) {
      deep = { callFrames: [], parent: deep };
    }
    expect(normalizeInitiator({ type: "script", stack: deep })?.frames).toBeUndefined();

    const manyInvalid = new Array(200).fill({ notAUrl: 123 });
    manyInvalid.push({ url: "https://example.com/late.js", lineNumber: 0, columnNumber: 0 });
    expect(
      normalizeInitiator({ type: "script", stack: { callFrames: manyInvalid } })?.frames,
    ).toBeUndefined();
  });
});

describe("formatInitiatorSummary", () => {
  it("reports Source unavailable when initiator is absent or bare other", () => {
    expect(formatInitiatorSummary(undefined)).toEqual({
      primaryLabel: "Source unavailable",
      frames: [],
      isUnavailable: true,
    });

    expect(formatInitiatorSummary({ type: "other", hasUserGesture: false })).toEqual({
      primaryLabel: "Source unavailable",
      frames: [],
      isUnavailable: true,
    });
  });

  it("includes gestureLabel even when source is unavailable if hasUserGesture is true", () => {
    expect(formatInitiatorSummary({ type: "other", hasUserGesture: true })).toEqual({
      primaryLabel: "Source unavailable",
      gestureLabel: "Browser reported a user gesture",
      frames: [],
      isUnavailable: true,
    });
  });

  it("formats script initiator from first frame using 1-indexed line and column", () => {
    const initiator: RequestInitiator = {
      type: "script",
      hasUserGesture: true,
      frames: [
        {
          functionName: "onSubmit",
          url: "https://example.com/form.js",
          lineNumber: 14,
          columnNumber: 7,
        },
      ],
    };
    expect(formatInitiatorSummary(initiator)).toEqual({
      primaryLabel: "Script: onSubmit",
      sourceLocation: "https://example.com/form.js:15:8",
      gestureLabel: "Browser reported a user gesture",
      frames: initiator.frames,
      isUnavailable: false,
    });
  });

  it("formats script initiator without functionName as Script", () => {
    const initiator: RequestInitiator = {
      type: "script",
      hasUserGesture: false,
      frames: [{ url: "https://example.com/anon.js", lineNumber: 0, columnNumber: 2 }],
    };
    expect(formatInitiatorSummary(initiator)).toEqual({
      primaryLabel: "Script",
      sourceLocation: "https://example.com/anon.js:1:3",
      frames: initiator.frames,
      isUnavailable: false,
    });
  });

  it("formats parser and other non-script types with url and without url", () => {
    expect(
      formatInitiatorSummary({
        type: "parser",
        url: "https://example.com/index.html",
        lineNumber: 41,
        hasUserGesture: false,
      }),
    ).toEqual({
      primaryLabel: "Parser",
      sourceLocation: "https://example.com/index.html:42:1",
      frames: [],
      isUnavailable: false,
    });

    expect(formatInitiatorSummary({ type: "preflight", hasUserGesture: false })).toEqual({
      primaryLabel: "CORS preflight",
      frames: [],
      isUnavailable: false,
    });

    expect(formatInitiatorSummary({ type: "preload", hasUserGesture: false })).toEqual({
      primaryLabel: "Preload",
      frames: [],
      isUnavailable: false,
    });

    expect(formatInitiatorSummary({ type: "SignedExchange", hasUserGesture: false })).toEqual({
      primaryLabel: "SignedExchange",
      frames: [],
      isUnavailable: false,
    });
  });

  it("falls back to first non-empty frame url or initiator.url when frames[0].url is empty", () => {
    const withLaterFrame = formatInitiatorSummary({
      type: "script",
      hasUserGesture: false,
      frames: [
        { functionName: "eval", url: "", lineNumber: 0, columnNumber: 0 },
        {
          functionName: "run",
          url: "https://example.com/runner.js",
          lineNumber: 4,
          columnNumber: 1,
        },
      ],
    });
    expect(withLaterFrame.primaryLabel).toBe("Script: eval");
    expect(withLaterFrame.sourceLocation).toBe("https://example.com/runner.js:5:2");

    const withInitiatorUrl = formatInitiatorSummary({
      type: "script",
      url: "https://example.com/fallback.js",
      lineNumber: 9,
      hasUserGesture: false,
      frames: [{ functionName: "eval", url: "", lineNumber: 0, columnNumber: 0 }],
    });
    expect(withInitiatorUrl.sourceLocation).toBe("https://example.com/fallback.js:10:1");
  });
});
