import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64, utf8Encode } from "../../src/shared/http/bytes";
import type { LlmExchange } from "../../src/shared/llm";
import { PROMPT_BYTE_CAP } from "./prompt";
import { MAX_DROPPED, MAX_OUTPUT_CHARS, createAssist, type StorageChanges } from "./assist";
import { createGateway, type FetchLike } from "./src/gateway/gateway";
import { SETTINGS_KEY, tokenKey, type StorageArea } from "./storage";

type Listener = (changes: StorageChanges, area: string) => void;

/** Session and local areas shared by every page, firing change events like chrome.storage. */
function createStores() {
  const listeners = new Set<Listener>();
  const area = (name: string): StorageArea & { data: Map<string, unknown> } => {
    const data = new Map<string, unknown>();
    const emit = (changes: StorageChanges) => listeners.forEach((l) => l(changes, name));
    return {
      data,
      get: async (k) => (data.has(k) ? { [k]: data.get(k) } : {}),
      getAll: async () => Object.fromEntries(data),
      set: async (items) => {
        const changes: StorageChanges = {};
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: data.get(k), newValue: structuredClone(v) };
          data.set(k, structuredClone(v));
        }
        emit(changes);
      },
      remove: async (k) => {
        if (!data.has(k)) return;
        const oldValue = data.get(k);
        data.delete(k);
        emit({ [k]: { oldValue } });
      },
    };
  };
  return {
    session: area("session"),
    local: area("local"),
    subscribe: (l: Listener) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

const TOKEN_KEY = tokenKey("anthropic");

const ex: LlmExchange = {
  request: {
    method: "GET",
    url: "https://example.com/api?token=abc123secret",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Authorization", value: "Bearer s3cr3t.value.here" }],
    body: { base64: bytesToBase64(utf8Encode("")) },
  },
};

type Granted = Set<string>;

function setup(
  over: { fetch?: FetchLike; baseOverride?: string; shared?: ReturnType<typeof createStores> } = {},
  granted: Granted = new Set(["https://api.anthropic.com/*"]),
) {
  const stores = over.shared ?? createStores();
  const { session, local } = stores;
  const permissions = {
    request: vi.fn(async ({ origins }: { origins: string[] }) => {
      origins.forEach((o) => granted.add(o));
      return true;
    }),
    remove: vi.fn(async ({ origins }: { origins: string[] }) => {
      origins.forEach((o) => granted.delete(o));
      return true;
    }),
    contains: vi.fn(async ({ origins }: { origins: string[] }) =>
      origins.every((o) => granted.has(o)),
    ),
  };
  const fetch = vi.fn<FetchLike>(
    over.fetch ?? (async () => new Response("data: [DONE]\n\n", { status: 200 })),
  );
  const gateway = createGateway({
    fetch,
    timeoutMs: 1_000,
    ...(over.baseOverride !== undefined ? { baseOverride: over.baseOverride } : {}),
  });
  const assist = createAssist({
    permissions,
    stores: { session, local },
    gateway,
    subscribe: stores.subscribe,
  });
  return { assist, session, local, permissions, fetch, stores, granted };
}

describe("assist lifecycle", () => {
  it("requests nothing and loads no token while disabled", async () => {
    const s = setup();
    s.session.data.set(TOKEN_KEY, "tok-1");
    await s.assist.load();
    expect(s.assist.settings.value.enabled).toBe(false);
    expect(s.assist.token.value).toBe("");
    expect(s.permissions.request).not.toHaveBeenCalled();
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("enable requests only the chosen origin, then loads the token", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.setProvider("openrouter");
    s.session.data.set(tokenKey("openrouter"), "tok-1");
    s.session.data.set(TOKEN_KEY, "anthropic-key");
    expect(await s.assist.enable()).toBe(true);
    expect(s.permissions.request).toHaveBeenCalledTimes(1);
    expect(s.permissions.request).toHaveBeenCalledWith({ origins: ["https://openrouter.ai/*"] });
    expect(s.assist.settings.value.enabled).toBe(true);
    expect(s.assist.token.value).toBe("tok-1");
  });

  it("stays disabled when the prompt is declined", async () => {
    const s = setup();
    s.permissions.request.mockResolvedValueOnce(false);
    await s.assist.load();
    expect(await s.assist.enable()).toBe(false);
    expect(s.assist.settings.value.enabled).toBe(false);
    expect(s.assist.settingsError.value).toMatch(/not granted/);
  });

  it("disable removes the origin and clears the token everywhere", async () => {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("tok-2");
    await s.assist.disable();
    expect(s.permissions.remove).toHaveBeenCalledWith({ origins: ["https://api.anthropic.com/*"] });
    expect(s.assist.token.value).toBe("");
    expect(s.session.data.has(TOKEN_KEY)).toBe(false);
    expect(s.local.data.has(TOKEN_KEY)).toBe(false);
    expect((s.local.data.get(SETTINGS_KEY) as { enabled: boolean }).enabled).toBe(false);
  });

  it("treats a revoked permission as disabled on load", async () => {
    const s = setup();
    s.local.data.set(SETTINGS_KEY, {
      enabled: true,
      provider: "openai",
      models: {},
      persistToken: false,
    });
    s.permissions.contains.mockResolvedValueOnce(false);
    await s.assist.load();
    expect(s.assist.settings.value.enabled).toBe(false);
  });

  it("keeps the token in session storage unless the disk warning is accepted", async () => {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("tok-3");
    expect(s.session.data.get(TOKEN_KEY)).toBe("tok-3");
    expect(await s.assist.setPersist(true, false)).toBe(false);
    expect(s.local.data.has(TOKEN_KEY)).toBe(false);
    expect(await s.assist.setPersist(true, true)).toBe(true);
    expect(s.local.data.get(TOKEN_KEY)).toBe("tok-3");
    expect(s.session.data.has(TOKEN_KEY)).toBe(false);
  });

  it("remembers each provider's model across provider switches", async () => {
    const s = setup();
    await s.assist.load();
    expect(s.assist.setModel("custom-1")).toBe(true);
    s.assist.setProvider("openai");
    expect(s.assist.currentModel.value).toBe("gpt-4.1-mini");
    s.assist.setModel("custom-2");
    s.assist.setProvider("anthropic");
    expect(s.assist.currentModel.value).toBe("custom-1");
    expect(s.assist.setModel("bad model")).toBe(false);
    expect(s.assist.currentModel.value).toBe("custom-1");
  });

  it("does not change provider while enabled", async () => {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    s.assist.setProvider("gemini");
    expect(s.assist.settings.value.provider).toBe("anthropic");
  });
});

describe("malformed streams", () => {
  it("gives up after too many malformed events instead of reading forever", async () => {
    let pulls = 0;
    const fetch: FetchLike = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            pulls++;
            c.enqueue(new TextEncoder().encode("data: {nope\n\n"));
          },
        }),
        { status: 200 },
      );
    const s = setup({ fetch });
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("k");
    s.assist.setQuestion("q");
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.assist.run.value).toMatchObject({ status: "error", dropped: MAX_DROPPED });
    expect(pulls).toBeLessThan(MAX_DROPPED + 5);
  });
});

describe("pages sharing storage", () => {
  async function twoPages() {
    const shared = createStores();
    const granted: Granted = new Set();
    const a = setup({ shared }, granted);
    const b = setup({ shared }, granted);
    await a.assist.load();
    await b.assist.load();
    return { a, b, shared };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("never hands one provider's key to another provider enabled in a second page", async () => {
    const { a, b } = await twoPages();
    await a.assist.enable();
    await a.assist.setToken("anthropic-key");
    await settle();
    expect(b.assist.settings.value.enabled).toBe(true);
    // Page B turns it off, switches to OpenRouter and turns it on again.
    await b.assist.disable();
    b.assist.setProvider("openrouter");
    await b.assist.enable();
    await settle();
    expect(b.assist.token.value).toBe("");
    expect(a.assist.token.value).toBe("");
    expect(a.assist.settings.value.provider).toBe("openrouter");
  });

  it("a provider switch in another page drops this page's key even without a disable", async () => {
    const { a, shared } = await twoPages();
    await a.assist.enable();
    await a.assist.setToken("anthropic-key");
    const stale = { ...a.assist.settings.value, provider: "openrouter" };
    await shared.local.set({ [SETTINGS_KEY]: stale });
    await settle();
    expect(a.assist.token.value).toBe("");
  });

  it("moving the token to disk keeps it in every page", async () => {
    const { a, b } = await twoPages();
    await a.assist.enable();
    await a.assist.setToken("tok-4");
    await settle();
    expect(b.assist.token.value).toBe("tok-4");
    expect(await a.assist.setPersist(true, true)).toBe(true);
    await settle();
    expect(a.assist.token.value).toBe("tok-4");
    expect(b.assist.token.value).toBe("tok-4");
    expect(a.local.data.get(TOKEN_KEY)).toBe("tok-4");
    expect(await a.assist.setPersist(false, false)).toBe(true);
    await settle();
    expect(b.assist.token.value).toBe("tok-4");
    expect(a.session.data.get(TOKEN_KEY)).toBe("tok-4");
    expect(a.local.data.has(TOKEN_KEY)).toBe(false);
  });

  it("turning off in one page stops the other page's send and its key", async () => {
    const hanging: FetchLike = (_u, init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    const shared = createStores();
    const granted: Granted = new Set();
    const a = setup({ shared }, granted);
    const b = setup({ shared, fetch: hanging }, granted);
    await a.assist.load();
    await b.assist.load();
    await a.assist.enable();
    await a.assist.setToken("k");
    await settle();
    expect(b.assist.token.value).toBe("k");
    b.assist.setQuestion("q");
    b.assist.buildPreview([ex]);
    b.assist.setReviewed(true);
    const sending = b.assist.send();
    await settle();
    expect(b.assist.run.value.status).toBe("sending");
    await a.assist.disable();
    await sending;
    expect(b.assist.run.value.status).toBe("aborted");
    expect(b.assist.token.value).toBe("");
    await b.assist.send();
    expect(b.assist.run.value).toMatchObject({ status: "error", error: "Turn on AI assist first" });
  });
});

describe("revoked access", () => {
  it("send re-checks access, then turns off and clears the token", async () => {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("k");
    s.assist.setQuestion("q");
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
    s.granted.clear();
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.assist.run.value.status).toBe("error");
    expect(s.assist.settings.value.enabled).toBe(false);
    expect(s.assist.token.value).toBe("");
    expect(s.session.data.has(TOKEN_KEY)).toBe(false);
  });

  it("load clears the token and the disk opt-in when access was revoked", async () => {
    const s = setup({}, new Set());
    s.local.data.set(SETTINGS_KEY, { enabled: true, provider: "anthropic", persistToken: true });
    s.local.data.set(TOKEN_KEY, "k");
    await s.assist.load();
    expect(s.assist.settings.value).toMatchObject({ enabled: false, persistToken: false });
    expect(s.local.data.has(TOKEN_KEY)).toBe(false);
    expect(s.assist.token.value).toBe("");
  });

  it("load leaves grants alone while off, so it cannot race another page's enable", async () => {
    const s = setup({}, new Set(["https://api.openai.com/*"]));
    await s.assist.load();
    expect(s.permissions.remove).not.toHaveBeenCalled();
    expect(s.granted.has("https://api.openai.com/*")).toBe(true);
  });

  it("a token read that resolves while disable is running is discarded", async () => {
    const s = setup();
    await s.assist.load();
    let releaseRead: () => void = () => undefined;
    const readGate = new Promise<void>((r) => (releaseRead = r));
    const get = s.session.get.bind(s.session);
    let first = true;
    s.session.get = async (k) => {
      if (!first) return get(k);
      first = false;
      await readGate;
      // The value it read before disable cleared the store.
      return { [k]: "stale-key" };
    };
    let releaseRevoke: () => void = () => undefined;
    const revokeGate = new Promise<void>((r) => (releaseRevoke = r));
    const remove = s.permissions.remove.getMockImplementation();
    s.permissions.remove.mockImplementationOnce(async (arg) => {
      await revokeGate;
      return remove ? remove(arg) : true;
    });
    const enabling = s.assist.enable();
    await new Promise((r) => setTimeout(r, 0));
    const disabling = s.assist.disable();
    await new Promise((r) => setTimeout(r, 0));
    // Disable has dropped the token but has not written enabled:false yet.
    expect(s.assist.settings.value.enabled).toBe(true);
    releaseRead();
    await enabling;
    expect(s.assist.token.value).toBe("");
    releaseRevoke();
    await disabling;
    expect(s.assist.settings.value.enabled).toBe(false);
    expect(s.assist.token.value).toBe("");
  });

  it("ignores an echo of its own settings write", async () => {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    const before = s.assist.settings.value;
    await s.local.set({ [SETTINGS_KEY]: structuredClone(before) });
    expect(s.assist.settings.value).toBe(before);
  });

  it("an onRemoved event for the active host turns it off", async () => {
    const shared = createStores();
    let fire: (origins: readonly string[]) => void = () => undefined;
    const granted: Granted = new Set();
    const base = setup({ shared }, granted);
    const assist = createAssist({
      permissions: base.permissions,
      stores: { session: shared.session, local: shared.local },
      gateway: createGateway({ fetch: base.fetch, timeoutMs: 1_000 }),
      onAccessRemoved: (l) => {
        fire = l;
        return () => undefined;
      },
    });
    await assist.load();
    await assist.enable();
    await assist.setToken("k");
    fire(["https://api.openai.com/*"]);
    expect(assist.settings.value.enabled).toBe(true);
    fire(["https://api.anthropic.com/*"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(assist.settings.value.enabled).toBe(false);
    expect(assist.token.value).toBe("");
  });
});

describe("output cap", () => {
  it("stops reading at the cap and says so", async () => {
    const enc = new TextEncoder();
    let pulls = 0;
    const big = "x".repeat(50_000);
    const fetch: FetchLike = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            pulls++;
            const delta = { type: "content_block_delta", delta: { type: "text_delta", text: big } };
            c.enqueue(enc.encode(`data: ${JSON.stringify(delta)}\n\n`));
          },
        }),
        { status: 200 },
      );
    const s = setup({ fetch });
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("k");
    s.assist.setQuestion("q");
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.assist.run.value).toMatchObject({ status: "done", capped: true });
    expect(s.assist.run.value.output.length).toBe(MAX_OUTPUT_CHARS);
    expect(pulls).toBeLessThan(10);
  });
});

describe("local provider", () => {
  it("requests only the host of the configured base URL", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.setProvider("local");
    expect(s.assist.setLocalBaseUrl("http://127.0.0.1:1234/v1")).toBe(true);
    await s.assist.enable();
    expect(s.permissions.request).toHaveBeenCalledWith({ origins: ["http://127.0.0.1/*"] });
    await s.assist.disable();
    expect(s.permissions.remove).toHaveBeenCalledWith({ origins: ["http://127.0.0.1/*"] });
  });

  it("refuses a non-local base URL and base changes while on", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.setProvider("local");
    expect(s.assist.setLocalBaseUrl("http://example.com:11434/v1")).toBe(false);
    expect(s.assist.settings.value.localBaseUrl).toBe("http://localhost:11434/v1");
    await s.assist.enable();
    expect(s.assist.setLocalBaseUrl("http://localhost:1234/v1")).toBe(false);
  });

  it("sends without a token to the configured server", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.setProvider("local");
    s.assist.setLocalBaseUrl("http://localhost:1234/v1");
    await s.assist.enable();
    s.assist.setQuestion("Explain");
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch.mock.calls[0]?.[0]).toBe("http://localhost:1234/v1/chat/completions");
    expect(s.fetch.mock.calls[0]?.[1].headers).not.toHaveProperty("authorization");
    expect(s.assist.run.value.status).toBe("done");
  });
});

describe("assist send", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function ready(s: ReturnType<typeof setup>) {
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("tok-4");
    s.assist.question.value = "Explain";
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
  }

  it("previews redacted text and sends nothing until Send", async () => {
    const s = setup();
    await ready(s);
    const preview = s.assist.preview.value;
    expect(preview?.ok).toBe(true);
    if (!preview?.ok) return;
    expect(preview.text).not.toContain("abc123secret");
    expect(preview.text).not.toContain("s3cr3t.value.here");
    expect(s.fetch).not.toHaveBeenCalled();
    await s.assist.send();
    expect(s.fetch).toHaveBeenCalledTimes(1);
    const body = String(s.fetch.mock.calls[0]?.[1].body);
    expect(JSON.parse(body).messages[0].content).toBe(preview.text);
    expect(s.assist.run.value.status).toBe("done");
  });

  it("refuses to send while disabled or without a preview", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.question.value = "q";
    s.assist.buildPreview([ex]);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.assist.run.value.status).toBe("error");
  });

  it("invalidates the preview when the question changes", async () => {
    const s = setup();
    await ready(s);
    s.assist.setQuestion("Something else");
    expect(s.assist.preview.value).toBeNull();
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("shows an error state when the provider never responds", async () => {
    const hanging: FetchLike = (_u, init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    const s = setup({ fetch: hanging });
    await ready(s);
    const p = s.assist.send();
    expect(s.assist.run.value.status).toBe("sending");
    await vi.advanceTimersByTimeAsync(1_001);
    await p;
    expect(s.assist.run.value).toMatchObject({
      status: "error",
      error: "The provider did not respond within 1 s",
    });
  });

  it("abort stops an in-flight send", async () => {
    const hanging: FetchLike = (_u, init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    const s = setup({ fetch: hanging });
    await ready(s);
    const p = s.assist.send();
    s.assist.abort();
    await p;
    expect(s.assist.run.value.status).toBe("aborted");
  });

  it("sends the chosen provider's model", async () => {
    const s = setup();
    await s.assist.load();
    s.assist.setModel("claude-custom");
    await ready(s);
    await s.assist.send();
    expect(JSON.parse(String(s.fetch.mock.calls[0]?.[1].body)).model).toBe("claude-custom");
  });

  it("uses the override base when given", async () => {
    const s = setup({ baseOverride: "http://127.0.0.1:1" });
    await ready(s);
    await s.assist.send();
    expect(s.fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:1/v1/messages");
  });
});

describe("scope", () => {
  it("changing scope clears the preview, and the preview keeps the scope summary", () => {
    const s = setup();
    s.assist.setQuestion("q");
    s.assist.previewScopeResult({
      exchanges: [ex],
      total: 30,
      cutBy: 10,
      missing: 0,
      excluded: 1,
      aborted: false,
    });
    expect(s.assist.preview.value?.ok).toBe(true);
    expect(s.assist.previewScope.value).toMatchObject({ total: 30, cutBy: 10, excluded: 1 });
    s.assist.setScope("filter");
    expect(s.assist.preview.value).toBeNull();
    expect(s.assist.scope.value).toBe("filter");
  });
});

describe("selection", () => {
  it("adds unique ids up to the cap and removes them", () => {
    const s = setup();
    s.assist.addToSelection(1);
    s.assist.addToSelection(1);
    s.assist.addToSelection(2);
    expect(s.assist.selection.value).toEqual([1, 2]);
    s.assist.removeFromSelection(1);
    expect(s.assist.selection.value).toEqual([2]);
  });
});

describe("assist editable preview", () => {
  const ex2: LlmExchange = {
    request: { ...ex.request, url: "https://example.com/second?x=1" },
  };
  async function ready(exchanges: LlmExchange[] = [ex]) {
    const s = setup();
    await s.assist.load();
    await s.assist.enable();
    await s.assist.setToken("tok-5");
    s.assist.question.value = "Explain";
    s.assist.buildPreview(exchanges);
    return s;
  }
  const sentContent = (s: Awaited<ReturnType<typeof ready>>): string =>
    JSON.parse(String(s.fetch.mock.calls[0]?.[1].body)).messages[0].content;

  it("sends exactly the edited text", async () => {
    const s = await ready();
    const edited = s.assist.text.value.replace("Context: authorized security testing.", "Hi.");
    s.assist.setDraft(edited);
    expect(s.assist.edited.value).toBe(true);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(sentContent(s)).toBe(edited);
  });

  it("does not send until the reviewed box is ticked, and un-ticks on every change", async () => {
    const s = await ready([ex, ex2]);
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.assist.run.value.status).toBe("error");
    s.assist.setReviewed(true);
    expect(s.assist.reviewed.value).toBe(true);
    s.assist.setDraft(`${s.assist.text.value} more`);
    expect(s.assist.reviewed.value).toBe(false);
    s.assist.setReviewed(true);
    s.assist.toggleExclude(0);
    s.assist.toggleExclude(0);
    expect(s.assist.reviewed.value).toBe(false);
    s.assist.setReviewed(true);
    s.assist.resetDraft();
    expect(s.assist.reviewed.value).toBe(false);
    s.assist.setReviewed(true);
    s.assist.setQuestion("Other");
    expect(s.assist.reviewed.value).toBe(false);
  });

  it("masks a secret pasted into the edit and blocks that send once", async () => {
    const s = await ready();
    s.assist.setDraft(`${s.assist.text.value}\nAuthorization: Bearer pastedtoken.abc123xyz`);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.assist.text.value).not.toContain("pastedtoken");
    expect(s.assist.text.value).toContain("Authorization: Bearer <secret-");
    expect(s.assist.editNotice.value).toContain("1 value(s) looked like secrets");
    expect(s.assist.reviewed.value).toBe(false);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(sentContent(s)).toBe(s.assist.text.value);
    expect(sentContent(s)).not.toContain("pastedtoken");
  });

  it("reset restores the redacted original", async () => {
    const s = await ready();
    const original = s.assist.text.value;
    s.assist.setDraft("something else");
    s.assist.resetDraft();
    expect(s.assist.text.value).toBe(original);
    expect(s.assist.edited.value).toBe(false);
    s.assist.setDraft(original);
    expect(s.assist.edited.value).toBe(false);
  });

  it("exclude removes an exchange, rebuilds the text and discards edits", async () => {
    const s = await ready([ex, ex2]);
    expect(s.assist.text.value).toContain("/second?x=1");
    s.assist.setDraft("my edit");
    s.assist.toggleExclude(1);
    expect(s.assist.text.value).not.toContain("/second?x=1");
    expect(s.assist.text.value).toContain("api?token=");
    expect(s.assist.edited.value).toBe(false);
    s.assist.toggleExclude(1);
    expect(s.assist.text.value).toContain("/second?x=1");
  });

  it("excluding everything shows an error and can be undone", async () => {
    const s = await ready();
    s.assist.toggleExclude(0);
    expect(s.assist.preview.value?.ok).toBe(false);
    s.assist.toggleExclude(0);
    expect(s.assist.preview.value?.ok).toBe(true);
  });

  it("enforces the byte cap on the edited text", async () => {
    const s = await ready();
    s.assist.setDraft("é".repeat(PROMPT_BYTE_CAP));
    expect(s.assist.outgoing.value.ok).toBe(false);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.assist.run.value.error).toContain("exceeds");
  });

  it("changing the question discards edits", async () => {
    const s = await ready();
    s.assist.setDraft("my edit");
    s.assist.setQuestion("New question");
    expect(s.assist.preview.value).toBeNull();
    expect(s.assist.edited.value).toBe(false);
    expect(s.assist.text.value).toBe("");
  });

  it("adding to the selection after an edit keeps the preview, marks it stale and blocks Send", async () => {
    const s = await ready();
    s.assist.setDraft("my edit");
    s.assist.addToSelection(7);
    expect(s.assist.selection.value).toContain(7);
    expect(s.assist.stale.value).toBe(true);
    expect(s.assist.text.value).toBe("my edit");
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.fetch).not.toHaveBeenCalled();
    s.assist.resetDraft();
    expect(s.assist.stale.value).toBe(false);
  });

  it("adding to the selection without edits clears the preview as before", async () => {
    const s = await ready();
    s.assist.addToSelection(7);
    expect(s.assist.preview.value).toBeNull();
    expect(s.assist.stale.value).toBe(false);
  });

  it("the redacted count follows the edited text", async () => {
    const s = await ready();
    const before = s.assist.secretsShown.value;
    s.assist.setDraft(`${s.assist.text.value}\nAuthorization: Bearer pastedtoken.abc123xyz`);
    s.assist.setReviewed(true);
    await s.assist.send();
    expect(s.assist.secretsShown.value).toBe(before + 1);
  });
});
