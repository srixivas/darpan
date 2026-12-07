export const PROVIDER_IDS = ["anthropic", "openai", "gemini", "openrouter"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ProviderInfo = {
  readonly label: string;
  /** Base URL; its host is the only host this provider may reach. */
  readonly base: string;
  /** Exact `optional_host_permissions` entry requested on enable. */
  readonly origin: string;
  readonly defaultModel: string;
  /** Forwards data to a model provider of its own choosing. */
  readonly thirdParty: boolean;
};

export const PROVIDERS: Readonly<Record<ProviderId, ProviderInfo>> = {
  anthropic: {
    label: "Anthropic",
    base: "https://api.anthropic.com",
    origin: "https://api.anthropic.com/*",
    defaultModel: "claude-sonnet-4-5",
    thirdParty: false,
  },
  openai: {
    label: "OpenAI",
    base: "https://api.openai.com",
    origin: "https://api.openai.com/*",
    defaultModel: "gpt-4.1-mini",
    thirdParty: false,
  },
  gemini: {
    label: "Gemini",
    base: "https://generativelanguage.googleapis.com",
    origin: "https://generativelanguage.googleapis.com/*",
    defaultModel: "gemini-2.5-flash",
    thirdParty: false,
  },
  openrouter: {
    label: "OpenRouter",
    base: "https://openrouter.ai",
    origin: "https://openrouter.ai/*",
    defaultModel: "openrouter/auto",
    thirdParty: true,
  },
};

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

export function providerOrigin(id: ProviderId): string {
  return PROVIDERS[id].origin;
}

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export function isValidModel(model: string): boolean {
  return MODEL_RE.test(model) && !model.includes("..");
}

export type ProviderRequestInput = {
  prompt: string;
  model: string;
  maxOutputTokens: number;
  token: string;
  /** Test builds only: replaces the provider base URL. */
  baseOverride?: string;
};

export type ProviderRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
};

const JSON_HEADERS = { "content-type": "application/json" };

/** Builds the streaming HTTP request for one provider. The token only ever goes in a header. */
export function buildProviderRequest(id: ProviderId, input: ProviderRequestInput): ProviderRequest {
  const base = input.baseOverride ?? PROVIDERS[id].base;
  const messages = [{ role: "user", content: input.prompt }];
  switch (id) {
    case "anthropic":
      return {
        url: `${base}/v1/messages`,
        headers: {
          ...JSON_HEADERS,
          "x-api-key": input.token,
          "anthropic-version": "2023-06-01",
          // Required by the API for calls whose Origin is a browser context such as an extension page.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: input.model,
          max_tokens: input.maxOutputTokens,
          stream: true,
          messages,
        }),
      };
    case "openai":
      return {
        url: `${base}/v1/chat/completions`,
        headers: { ...JSON_HEADERS, authorization: `Bearer ${input.token}` },
        body: JSON.stringify({
          model: input.model,
          max_completion_tokens: input.maxOutputTokens,
          stream: true,
          messages,
        }),
      };
    case "openrouter":
      return {
        url: `${base}/api/v1/chat/completions`,
        headers: { ...JSON_HEADERS, authorization: `Bearer ${input.token}` },
        body: JSON.stringify({
          model: input.model,
          max_tokens: input.maxOutputTokens,
          stream: true,
          messages,
        }),
      };
    case "gemini":
      return {
        url: `${base}/v1beta/models/${encodeURIComponent(input.model)}:streamGenerateContent?alt=sse`,
        headers: { ...JSON_HEADERS, "x-goog-api-key": input.token },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: input.prompt }] }],
          generationConfig: { maxOutputTokens: input.maxOutputTokens },
        }),
      };
  }
}
