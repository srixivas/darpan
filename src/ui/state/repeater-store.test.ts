import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, RepeaterResultDto, SessionStateDto } from "../../shared/dto";
import { bytesToBase64, utf8Encode } from "../../shared/http";
import { MAX_RAW_CHARS, type UiToBg } from "../../shared/messages";

const sent: UiToBg[] = [];
const mockOnline = signal(true);
const mockSession = signal<SessionStateDto>({ kind: "detached" });
const mockSynced = signal(true);

vi.mock("./bg-client", () => ({
  send: (msg: UiToBg) => {
    sent.push(msg);
  },
  online: mockOnline,
  session: mockSession,
  synced: mockSynced,
}));

function makeResult(over: Partial<RepeaterResultDto> = {}): RepeaterResultDto {
  return {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "content-type", value: "text/plain" }],
    body: { base64: "b2s=" },
    timings: { sentAt: 1000, ms: 12 },
    size: 2,
    warnings: [],
    ...over,
  };
}

function makeHistoryEntry(over: Partial<HistoryEntryDto> = {}): HistoryEntryDto {
  return {
    id: 1,
    requestId: "req-1",
    contextType: "page",
    resourceType: "XHR",
    startedAt: 1000,
    state: "complete",
    flags: {
      preflight: false,
      fromCache: false,
      redirected: false,
      requestBodyIncomplete: false,
    },
    request: {
      method: "POST",
      url: "https://example.com/upload",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Host", value: "example.com" },
        { name: "Content-Length", value: "4" },
      ],
      body: { base64: bytesToBase64(utf8Encode("test")) },
    },
    ...over,
  };
}

type StorageChangeListener = (
  changes: Record<string, { newValue?: unknown }>,
  area: string,
) => void;

function stubChrome(
  opts: {
    initial?: Record<string, unknown>;
    inIncognitoContext?: boolean;
    tabIncognito?: boolean | ((tabId: number) => boolean | Promise<boolean>);
    failGet?: boolean;
    failSet?: boolean;
    failTabsGet?: boolean;
    onSet?: (items: Record<string, unknown>) => Promise<void> | void;
    onGet?: (key: string) => Promise<Record<string, unknown>>;
  } = {},
) {
  const localData: Record<string, unknown> = { ...(opts.initial ?? {}) };
  const listeners = new Set<StorageChangeListener>();

  const set = vi.fn(async (items: Record<string, unknown>) => {
    if (opts.onSet) await opts.onSet(items);
    if (opts.failSet) throw new Error("QUOTA_BYTES");
    Object.assign(localData, items);
  });
  const get = vi.fn(async (key: string) => {
    if (opts.onGet) return await opts.onGet(key);
    if (opts.failGet) throw new Error("storage read failed");
    return { [key]: localData[key] };
  });

  const tabsGet = vi.fn(async (tabId: number) => {
    if (opts.failTabsGet) throw new Error("No tab with id");
    const incog =
      typeof opts.tabIncognito === "function"
        ? await opts.tabIncognito(tabId)
        : (opts.tabIncognito ?? false);
    return { incognito: incog };
  });

  vi.stubGlobal("chrome", {
    extension: { inIncognitoContext: opts.inIncognitoContext ?? false },
    tabs: { get: tabsGet },
    storage: {
      local: { get, set },
      onChanged: {
        addListener: (l: StorageChangeListener) => listeners.add(l),
        removeListener: (l: StorageChangeListener) => listeners.delete(l),
      },
    },
  });

  return {
    localData,
    get,
    set,
    tabsGet,
    emitChange(key: string, newValue: unknown, area = "local") {
      for (const l of listeners) l({ [key]: { newValue } }, area);
    },
  };
}

async function loadModules() {
  vi.resetModules();
  const store = await import("./repeater-store");
  const nav = await import("./nav");
  const sendEntry = await import("./send-entry");
  return { ...store, ...nav, ...sendEntry };
}

beforeEach(() => {
  sent.length = 0;
  mockOnline.value = true;
  mockSession.value = { kind: "detached" };
  mockSynced.value = true;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("repeater-store tab CRUD", () => {
  it("creates, selects, renames, updates, and closes tabs cleanly", async () => {
    stubChrome();
    const s = await loadModules();

    const t1 = s.newTab();
    const t2 = s.newTab({ name: "Second", raw: "GET /b HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    const t3 = s.newTab();

    expect(s.repeaterTabs.value.map((t) => t.id)).toEqual([t1.id, t2.id, t3.id]);
    expect(s.activeRepeaterTabId.value).toBe(t3.id);

    s.selectTab(t2.id);
    expect(s.activeRepeaterTabId.value).toBe(t2.id);

    s.renameTab(t2.id, "  Auth Check  ");
    expect(s.activeRepeaterTab()?.name).toBe("Auth Check");

    // Empty rename is ignored; overlong names are capped at MAX_TAB_NAME_CHARS.
    s.renameTab(t2.id, "   ");
    expect(s.activeRepeaterTab()?.name).toBe("Auth Check");
    s.renameTab(t2.id, "x".repeat(s.MAX_TAB_NAME_CHARS + 25));
    expect(s.activeRepeaterTab()?.name).toHaveLength(s.MAX_TAB_NAME_CHARS);

    s.updateRaw(t2.id, "POST /b HTTP/1.1\r\nHost: example.com\r\n\r\nhi");
    s.setFollowRedirects(t2.id, true);
    expect(s.activeRepeaterTab()?.raw).toContain("POST /b");
    expect(s.activeRepeaterTab()?.followRedirects).toBe(true);

    // Closing active middle tab moves focus to next tab (t3), then closing t3 moves to t1.
    s.closeTab(t2.id);
    expect(s.activeRepeaterTabId.value).toBe(t3.id);
    s.closeTab(t3.id);
    expect(s.activeRepeaterTabId.value).toBe(t1.id);
    s.closeTab(t1.id);
    expect(s.repeaterTabs.value).toEqual([]);
    expect(s.activeRepeaterTabId.value).toBeNull();
  });
});

describe("sendActive, handleRepeaterResult, clearPendingRepeaterSends, and history navigation", () => {
  it("passes tab scheme in repeater.send and omits it when undefined", async () => {
    stubChrome();
    const s = await loadModules();

    const httpTab = s.newTab({
      raw: "GET /plain HTTP/1.1\r\nHost: example.com\r\n\r\n",
      scheme: "http",
    });
    expect(httpTab.scheme).toBe("http");
    expect(s.sendActive()).toBe(true);
    expect(sent[0]).toMatchObject({ type: "repeater.send", scheme: "http" });

    const bareTab = s.newTab({ raw: "GET /bare HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    expect(bareTab.scheme).toBeUndefined();
    expect(s.sendActive()).toBe(true);
    expect(sent[1]).toMatchObject({ type: "repeater.send" });
    expect("scheme" in (sent[1] as Record<string, unknown>)).toBe(false);
  });

  it("tracks in-flight sends, records the sent raw snapshot, and supports back/forward", async () => {
    stubChrome();
    const s = await loadModules();
    const tab = s.newTab({ raw: "GET /one HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    s.setFollowRedirects(tab.id, true);

    expect(s.sendActive()).toBe(true);
    expect(s.repeaterPendingIds.value.has(tab.id)).toBe(true);
    // Duplicate send on the same tab while in flight is rejected.
    expect(s.sendActive()).toBe(false);
    expect(sent).toHaveLength(1);
    const send1 = sent[0];
    expect(send1?.type).toBe("repeater.send");
    if (send1?.type !== "repeater.send") throw new Error("expected repeater.send");
    expect(send1.followRedirects).toBe(true);

    // Editing raw while request 1 is in flight does not corrupt history entry 1.
    s.updateRaw(tab.id, "GET /two HTTP/1.1\r\nHost: example.com\r\n\r\n");
    s.handleRepeaterResult(send1.id, makeResult({ status: 201 }));

    expect(s.repeaterPendingIds.value.has(tab.id)).toBe(false);
    expect(s.activeRepeaterTab()?.history).toHaveLength(1);
    expect(s.activeRepeaterTab()?.history[0]?.raw).toContain("/one");
    expect(s.activeRepeaterTab()?.history[0]?.result.status).toBe(201);
    expect(s.activeRepeaterTab()?.cursor).toBe(0);

    // Send request 2.
    expect(s.sendActive()).toBe(true);
    const send2 = sent[1];
    if (send2?.type !== "repeater.send") throw new Error("expected repeater.send");
    s.handleRepeaterResult(send2.id, makeResult({ status: 202 }));

    expect(s.activeRepeaterTab()?.history).toHaveLength(2);
    expect(s.activeRepeaterTab()?.cursor).toBe(1);

    // Back / forward navigation updates cursor and raw.
    s.stepHistory(tab.id, -1);
    expect(s.activeRepeaterTab()?.cursor).toBe(0);
    expect(s.activeRepeaterTab()?.raw).toContain("/one");
    // Clamps at 0.
    s.stepHistory(tab.id, -1);
    expect(s.activeRepeaterTab()?.cursor).toBe(0);

    s.stepHistory(tab.id, 1);
    expect(s.activeRepeaterTab()?.cursor).toBe(1);
    expect(s.activeRepeaterTab()?.raw).toContain("/two");
    // Clamps at last.
    s.stepHistory(tab.id, 1);
    expect(s.activeRepeaterTab()?.cursor).toBe(1);
  });

  it("stops waiting after the send timeout and ignores a late reply", async () => {
    stubChrome();
    vi.useFakeTimers();
    try {
      const s = await loadModules();
      const tab = s.newTab({ raw: "GET /slow HTTP/1.1\r\nHost: example.com\r\n\r\n" });
      expect(s.sendActive()).toBe(true);
      const first = sent[0];
      if (first?.type !== "repeater.send") throw new Error("expected repeater.send");
      vi.advanceTimersByTime(s.SEND_TIMEOUT_MS + 1);
      expect(s.repeaterPendingIds.value.has(tab.id)).toBe(false);
      expect(s.activeRepeaterTab()?.history[0]?.result.error).toMatch(/No reply/);
      s.handleRepeaterResult(first.id, makeResult());
      expect(s.activeRepeaterTab()?.history).toHaveLength(1);
      expect(s.sendActive()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clearPendingRepeaterSends clears pending state, records optional reason, and ignores late replies", async () => {
    stubChrome();
    const s = await loadModules();

    // No-op when nothing is pending.
    s.clearPendingRepeaterSends("ignored");
    expect(s.repeaterPendingIds.value.size).toBe(0);

    const t1 = s.newTab({ raw: "GET /pending-1 HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    expect(s.sendActive()).toBe(true);
    const send1 = sent[0];
    if (send1?.type !== "repeater.send") throw new Error("expected repeater.send");

    // Edit raw after sending; cleared error entry must record the sent snapshot.
    s.updateRaw(t1.id, "GET /edited-after HTTP/1.1\r\nHost: example.com\r\n\r\n");
    s.clearPendingRepeaterSends("Background connection lost");

    expect(s.repeaterPendingIds.value.size).toBe(0);
    expect(s.activeRepeaterTab()?.history).toHaveLength(1);
    expect(s.activeRepeaterTab()?.history[0]?.raw).toContain("/pending-1");
    expect(s.activeRepeaterTab()?.history[0]?.result.error).toBe("Background connection lost");

    // Late result for cleared send is ignored.
    s.handleRepeaterResult(send1.id, makeResult({ status: 200 }));
    expect(s.activeRepeaterTab()?.history).toHaveLength(1);

    // Clearing without reason clears pending without appending an error entry.
    expect(s.sendActive()).toBe(true);
    expect(s.repeaterPendingIds.value.has(t1.id)).toBe(true);
    s.clearPendingRepeaterSends();
    expect(s.repeaterPendingIds.value.size).toBe(0);
    expect(s.activeRepeaterTab()?.history).toHaveLength(1);
  });

  it("records a local error when offline or oversized without sending, and caps history raw", async () => {
    stubChrome();
    const s = await loadModules();
    const tab = s.newTab({ raw: "GET /x HTTP/1.1\r\nHost: example.com\r\n\r\n" });

    mockOnline.value = false;
    expect(s.sendActive()).toBe(false);
    expect(sent).toEqual([]);
    expect(s.activeRepeaterTab()?.history[0]?.result.error).toMatch(/Not connected/i);

    mockOnline.value = true;
    s.updateRaw(tab.id, "x".repeat(MAX_RAW_CHARS + 500));
    expect(s.sendActive()).toBe(false);
    expect(sent).toEqual([]);
    expect(s.activeRepeaterTab()?.history[1]?.result.error).toMatch(/10 MB/);
    expect(s.activeRepeaterTab()?.history[1]?.raw.length).toBe(MAX_RAW_CHARS);
  });

  it("ignores results for closed tabs or unknown send ids", async () => {
    stubChrome();
    const s = await loadModules();
    const tab = s.newTab({ raw: "GET /x HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    s.sendActive();
    const send1 = sent[0];
    if (send1?.type !== "repeater.send") throw new Error("expected repeater.send");
    s.closeTab(tab.id);
    s.handleRepeaterResult(send1.id, makeResult());
    s.handleRepeaterResult("unknown-id", makeResult());
    expect(s.repeaterPendingIds.value.size).toBe(0);
    expect(s.repeaterTabs.value).toEqual([]);
  });
});

describe("sendToRepeater, sendEntryToRepeater, and pasteCurlToRepeater", () => {
  it("sendToRepeater creates a tab, switches to Repeater, and deduplicates handoffNonce", async () => {
    stubChrome();
    const s = await loadModules();
    expect(s.section.value).toBe("Dashboard");

    const t1 = s.sendToRepeater("POST /login HTTP/1.1\r\nHost: example.com\r\n\r\na=1");
    expect(s.section.value).toBe("Repeater");
    expect(s.activeRepeaterTabId.value).toBe(t1.id);
    expect(t1.name).toBe("POST /login");

    const a = s.sendToRepeater("GET /h HTTP/1.1\r\nHost: example.com\r\n\r\n", undefined, {
      handoffNonce: "nonce-1",
    });
    const b = s.sendToRepeater("GET /h HTTP/1.1\r\nHost: example.com\r\n\r\n", undefined, {
      handoffNonce: "nonce-1",
    });
    expect(b.id).toBe(a.id);
    expect(s.repeaterTabs.value).toHaveLength(2);
  });

  it("pasteCurlToRepeater parses valid curl into a new Repeater tab and rejects >10 MB requests", async () => {
    stubChrome();
    const s = await loadModules();

    const bad = s.pasteCurlToRepeater("wget https://example.com");
    expect(bad.ok).toBe(false);
    expect(s.repeaterTabs.value).toHaveLength(0);
    expect(s.section.value).toBe("Dashboard");

    const good = s.pasteCurlToRepeater(
      "curl -X PUT -H 'X-Token: abc' -d '{\"k\":1}' http://example.com:8080/api?v=2",
    );
    expect(good.ok).toBe(true);
    if (!good.ok) throw new Error("expected ok");
    expect(good.tab.scheme).toBe("http");
    expect(good.tab.name).toBe("PUT /api?v=2");
    expect(good.tab.raw).toContain("PUT /api?v=2 HTTP/1.1");
    expect(good.tab.raw).toContain("Host: example.com:8080");
    expect(good.tab.raw).toContain("X-Token: abc");
    expect(good.tab.raw).toContain('{"k":1}');
    expect(s.section.value).toBe("Repeater");
    expect(s.activeRepeaterTabId.value).toBe(good.tab.id);

    // Repeating urlencoded spaces expands >3x inside 4 MB shell limit to exceed MAX_RAW_CHARS.
    const huge = s.pasteCurlToRepeater(
      `curl -X POST https://example.com/big --data-urlencode '${" ".repeat(3_500_000)}'`,
    );
    expect(huge.ok).toBe(false);
    if (huge.ok) throw new Error("expected error for oversized curl");
    expect(huge.error).toMatch(/10 MB/);
  });

  it("sendEntryToRepeater strips unavailable/binary bodies, avoids placeholders, and warns cleanly", async () => {
    stubChrome();
    const s = await loadModules();

    const unavailTab = s.sendEntryToRepeater(
      makeHistoryEntry({
        request: {
          method: "POST",
          url: "https://example.com/u",
          httpVersion: "HTTP/1.1",
          headers: [
            { name: "Host", value: "example.com" },
            { name: "Content-Length", value: "999" },
          ],
          body: { base64: "", unavailable: "too large to capture" },
        },
      }),
    );
    expect(unavailTab.raw).not.toContain("[body unavailable");
    expect(unavailTab.raw).not.toContain("Content-Length: 999");
    expect(unavailTab.warning).toMatch(/unavailable/i);

    const binTab = s.sendEntryToRepeater(
      makeHistoryEntry({
        request: {
          method: "POST",
          url: "https://example.com/bin",
          httpVersion: "HTTP/1.1",
          headers: [
            { name: "Host", value: "example.com" },
            { name: "Content-Length", value: "4" },
          ],
          body: { base64: bytesToBase64(new Uint8Array([0xff, 0xfe, 0x00, 0x01])) },
        },
      }),
    );
    expect(binTab.raw).not.toContain("[binary body:");
    expect(binTab.raw).not.toContain("Content-Length:");
    expect(binTab.warning).toMatch(/Binary request body/i);

    const truncTab = s.sendEntryToRepeater(
      makeHistoryEntry({
        flags: {
          preflight: false,
          fromCache: false,
          redirected: false,
          requestBodyIncomplete: true,
        },
        request: {
          method: "POST",
          url: "https://example.com/trunc",
          httpVersion: "HTTP/1.1",
          headers: [{ name: "Host", value: "example.com" }],
          body: { base64: bytesToBase64(utf8Encode("partial")), truncated: true },
        },
      }),
    );
    expect(truncTab.raw).toContain("partial");
    expect(truncTab.raw).not.toContain("[body truncated]");
    expect(truncTab.warning).toMatch(/truncated/i);

    s.dismissTabWarning(truncTab.id);
    expect(s.activeRepeaterTab()?.warning).toBeUndefined();
  });
});

describe("capping, persistence, hydration races, and incognito protection", () => {
  it("caps tabs at 20 and history per tab at 20", async () => {
    stubChrome();
    const s = await loadModules();

    for (let i = 0; i < 25; i++) {
      s.newTab({ name: `Tab ${i}`, raw: `GET /${i} HTTP/1.1\r\nHost: example.com\r\n\r\n` });
    }
    expect(s.repeaterTabs.value).toHaveLength(s.MAX_REPEATER_TABS);
    expect(s.repeaterTabs.value[0]?.name).toBe("Tab 5");
    expect(s.repeaterTabs.value.at(-1)?.name).toBe("Tab 24");

    const active = s.activeRepeaterTab();
    if (!active) throw new Error("expected active tab");
    for (let i = 0; i < 25; i++) {
      s.updateRaw(active.id, `GET /step-${i} HTTP/1.1\r\nHost: example.com\r\n\r\n`);
      s.sendActive();
      const msg = sent.at(-1);
      if (msg?.type !== "repeater.send") throw new Error("expected repeater.send");
      s.handleRepeaterResult(msg.id, makeResult({ status: 200 + i }));
    }
    const updated = s.activeRepeaterTab();
    expect(updated?.history).toHaveLength(s.MAX_REPEATER_HISTORY);
    expect(updated?.history[0]?.raw).toContain("/step-5");
    expect(updated?.history.at(-1)?.raw).toContain("/step-24");
    expect(updated?.cursor).toBe(s.MAX_REPEATER_HISTORY - 1);
  });

  it("persists to chrome.storage.local, hydrates on init, and syncs remote changes", async () => {
    const chromeStub = stubChrome();
    const s1 = await loadModules();
    const stop1 = await s1.initRepeaterStore();
    const t = s1.newTab({ name: "Persisted", raw: "GET /p HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalled());
    stop1();

    // Simulate reload in a fresh module instance sharing the same storage snapshot.
    const saved = chromeStub.localData[s1.REPEATER_STORAGE_KEY];
    stubChrome({ initial: { [s1.REPEATER_STORAGE_KEY]: saved } });
    const s2 = await loadModules();
    const stop2 = await s2.initRepeaterStore();
    expect(s2.repeaterTabs.value).toHaveLength(1);
    expect(s2.repeaterTabs.value[0]?.name).toBe("Persisted");
    expect(s2.activeRepeaterTabId.value).toBe(t.id);
    stop2();
  });

  it("waits for snapshot and hydration before flushing so startup handoffs never wipe saved tabs", async () => {
    const savedState = {
      writer: "old-session",
      activeTabId: "saved-1",
      tabs: [
        {
          id: "saved-1",
          name: "Saved Tab",
          raw: "GET /saved HTTP/1.1\r\nHost: example.com\r\n\r\n",
          followRedirects: false,
          history: [],
          cursor: -1,
        },
      ],
    };

    let releaseGet!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGet = resolve;
    });
    const chromeStub = stubChrome({
      initial: { "darpan.repeater": savedState },
      onGet: async (key) => {
        await gate;
        return { [key]: savedState };
      },
    });

    mockSynced.value = false;
    mockSession.value = { kind: "detached" };
    const s = await loadModules();
    const stop = await s.initRepeaterStore();

    // Startup handoff arrives before snapshot / storage hydration completes.
    const handoffTab = s.sendToRepeater(
      "GET /handoff HTTP/1.1\r\nHost: example.com\r\n\r\n",
      "Handoff",
      {
        handoffNonce: "n-start",
      },
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(chromeStub.get).not.toHaveBeenCalled();
    expect(chromeStub.set).not.toHaveBeenCalled();

    // Snapshot arrives -> hydration runs and waits on storage.get.
    mockSynced.value = true;
    await vi.waitFor(() => expect(chromeStub.get).toHaveBeenCalled());
    expect(chromeStub.set).not.toHaveBeenCalled();

    // Storage read completes -> saved tab is preserved alongside handoff tab, then flushed.
    releaseGet();
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalled());
    expect(s.repeaterTabs.value.map((t) => t.name)).toEqual(["Saved Tab", "Handoff"]);
    expect(s.activeRepeaterTabId.value).toBe(handoffTab.id);
    stop();
  });

  it("never persists in incognito context, when tab lookup fails (fail closed), or when tainted before detach", async () => {
    const incog = stubChrome({ inIncognitoContext: true });
    const s1 = await loadModules();
    const stop1 = await s1.initRepeaterStore();
    s1.newTab({ name: "Secret", raw: "GET /secret HTTP/1.1\r\nHost: example.com\r\n\r\n" });
    await Promise.resolve();
    await Promise.resolve();
    expect(incog.set).not.toHaveBeenCalled();
    stop1();

    // Failed chrome.tabs.get must fail CLOSED (never hydrate or persist).
    const failLookup = stubChrome({
      failTabsGet: true,
      initial: {
        "darpan.repeater": {
          activeTabId: "saved-1",
          tabs: [
            {
              id: "saved-1",
              name: "Normal",
              raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
              followRedirects: false,
              history: [],
              cursor: -1,
            },
          ],
        },
      },
    });
    mockSession.value = {
      kind: "attached",
      tabId: 77,
      title: "Closed?",
      url: "https://example.com/",
      children: [],
    };
    const sFail = await loadModules();
    const stopFail = await sFail.initRepeaterStore();
    expect(sFail.repeaterTabs.value).toEqual([]);
    sFail.newTab({ name: "Fail Closed" });
    await Promise.resolve();
    await Promise.resolve();
    expect(failLookup.set).not.toHaveBeenCalled();
    stopFail();

    // Tainted incognito tabs stay strictly in-memory even after detaching or switching to a normal tab.
    vi.useFakeTimers();
    const tabIncog = stubChrome({
      inIncognitoContext: false,
      tabIncognito: (id) => id === 7,
    });
    mockSession.value = {
      kind: "attached",
      tabId: 7,
      title: "Incog",
      url: "https://example.com/",
      children: [],
    };
    const s2 = await loadModules();
    const stop2 = await s2.initRepeaterStore();
    const secretTab = s2.newTab({
      name: "Secret 2",
      raw: "GET /s2 HTTP/1.1\r\nHost: example.com\r\n\r\n",
    });
    s2.updateRaw(secretTab.id, "GET /s2-debounced HTTP/1.1\r\nHost: example.com\r\n\r\n");

    // Immediately detach and attach to a normal tab before debounce timer fires.
    mockSession.value = { kind: "detached" };
    mockSession.value = {
      kind: "attached",
      tabId: 1,
      title: "Normal",
      url: "https://example.com/",
      children: [],
    };
    await vi.advanceTimersByTimeAsync(s2.PERSIST_DEBOUNCE_MS + 100);
    expect(tabIncog.set).not.toHaveBeenCalled();
    stop2();
  });

  it("serializes atomic writing lock and re-checks incognito inside dirty loop", async () => {
    let releaseFirstSet!: () => void;
    let setCount = 0;
    const gate = new Promise<void>((resolve) => {
      releaseFirstSet = resolve;
    });
    const chromeStub = stubChrome({
      tabIncognito: (id) => id === 99,
      onSet: async () => {
        setCount++;
        if (setCount === 1) await gate;
      },
    });
    const s = await loadModules();
    const stop = await s.initRepeaterStore();

    // First write starts and awaits on chrome.storage.local.set.
    s.newTab({ name: "First" });
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalledTimes(1));

    // While first write is in flight, session switches to incognito tab and marks dirty.
    mockSession.value = {
      kind: "attached",
      tabId: 99,
      title: "Incog",
      url: "https://example.com/",
      children: [],
    };
    s.newTab({ name: "Incog Edit" });

    releaseFirstSet();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Second dirty iteration must observe incognito and refuse to write the incognito tab.
    expect(chromeStub.set).toHaveBeenCalledTimes(1);
    stop();
  });

  it("debounces updateRaw (~400ms) and omits >256 KB response bodies from storage while keeping them in memory", async () => {
    vi.useFakeTimers();
    const chromeStub = stubChrome();
    const s = await loadModules();
    const stop = await s.initRepeaterStore();

    const tab = s.newTab({ name: "Debounce" });
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalledTimes(1));

    // Rapid typing must debounce into one extra storage write after PERSIST_DEBOUNCE_MS.
    s.updateRaw(tab.id, "GET /1 HTTP/1.1\r\nHost: example.com\r\n\r\n");
    s.updateRaw(tab.id, "GET /12 HTTP/1.1\r\nHost: example.com\r\n\r\n");
    s.updateRaw(tab.id, "GET /123 HTTP/1.1\r\nHost: example.com\r\n\r\n");
    await vi.advanceTimersByTimeAsync(s.PERSIST_DEBOUNCE_MS - 50);
    expect(chromeStub.set).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(chromeStub.set).toHaveBeenCalledTimes(2);
    const afterDebounce = chromeStub.localData[s.REPEATER_STORAGE_KEY] as {
      tabs: Array<{ raw: string }>;
    };
    expect(afterDebounce.tabs[0]?.raw).toContain("/123");

    // Oversized (>256 KB) response body stays in memory, but its body payload is omitted in storage.
    const bigBytes = new Uint8Array(s.MAX_PERSIST_BODY_BYTES + 1024).fill(65);
    const bigBase64 = bytesToBase64(bigBytes);
    s.sendActive();
    const sendMsg = sent.at(-1);
    if (sendMsg?.type !== "repeater.send") throw new Error("expected repeater.send");
    s.handleRepeaterResult(
      sendMsg.id,
      makeResult({ body: { base64: bigBase64 }, size: bigBytes.length }),
    );
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalledTimes(3));

    expect(s.activeRepeaterTab()?.history[0]?.result.body?.base64).toBe(bigBase64);
    const persisted = chromeStub.localData[s.REPEATER_STORAGE_KEY] as {
      tabs: Array<{ history: Array<{ result: RepeaterResultDto }> }>;
    };
    const savedBody = persisted.tabs[0]?.history[0]?.result.body;
    expect(savedBody?.base64).toBe("");
    expect(savedBody?.unavailable).toMatch(/256 KB/);
    stop();
  });

  it("handles storage read/write errors and malformed data gracefully", async () => {
    stubChrome({
      initial: { darpan: "junk", "darpan.repeater": { tabs: [{ bad: true }, null] } },
      failSet: true,
    });
    const s1 = await loadModules();
    const stop1 = await s1.initRepeaterStore();
    expect(s1.repeaterTabs.value).toEqual([]);
    expect(() => s1.newTab({ name: "Ok" })).not.toThrow();
    await Promise.resolve();
    stop1();

    stubChrome({ failGet: true });
    const s2 = await loadModules();
    const stop2 = await s2.initRepeaterStore();
    expect(s2.repeaterTabs.value).toEqual([]);
    stop2();
  });

  it("applies remote storage updates while ignoring echoes and blocking incognito onStorage", async () => {
    const chromeStub = stubChrome({ tabIncognito: (id) => id === 7 });
    const s = await loadModules();
    const stop = await s.initRepeaterStore();
    const localTab = s.newTab({ name: "Local" });
    await vi.waitFor(() => expect(chromeStub.set).toHaveBeenCalled());

    const ownPayload = chromeStub.localData[s.REPEATER_STORAGE_KEY] as Record<string, unknown>;
    s.updateRaw(localTab.id, "GET /newer HTTP/1.1\r\nHost: example.com\r\n\r\n");
    // Own stale echo must not overwrite newer local raw text.
    chromeStub.emitChange(s.REPEATER_STORAGE_KEY, ownPayload);
    expect(s.activeRepeaterTab()?.raw).toContain("/newer");

    // Remote write from another surface applies when non-incognito.
    chromeStub.emitChange(s.REPEATER_STORAGE_KEY, {
      writer: "other-surface",
      activeTabId: "remote-1",
      tabs: [
        {
          id: "remote-1",
          name: "From Popup",
          raw: "GET /remote HTTP/1.1\r\nHost: example.com\r\n\r\n",
          followRedirects: false,
          history: [],
          cursor: -1,
        },
      ],
    });
    expect(s.repeaterTabs.value).toHaveLength(1);
    expect(s.repeaterTabs.value[0]?.name).toBe("From Popup");
    expect(s.activeRepeaterTabId.value).toBe("remote-1");

    // Remote write must NOT apply when attached to an incognito tab.
    mockSession.value = {
      kind: "attached",
      tabId: 7,
      title: "Incog",
      url: "https://example.com/",
      children: [],
    };
    chromeStub.emitChange(s.REPEATER_STORAGE_KEY, {
      writer: "other-surface",
      activeTabId: "remote-2",
      tabs: [
        {
          id: "remote-2",
          name: "Should Not Apply",
          raw: "GET /x HTTP/1.1\r\nHost: example.com\r\n\r\n",
          followRedirects: false,
          history: [],
          cursor: -1,
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(s.repeaterTabs.value[0]?.name).toBe("From Popup");
    stop();
  });
});
