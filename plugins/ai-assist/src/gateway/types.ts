import type { SseEvent } from "./sse";

/** How settings group providers: hosted APIs, routers that forward elsewhere, this machine. */
export type ProviderGroup = "cloud" | "router" | "local";

/** A provider whose base URL the user sets (a local server), with suggestions and a host check. */
export type UserBase = {
  readonly presets: readonly { readonly label: string; readonly url: string }[];
  /** True only for URLs this provider may be pointed at. */
  validate(url: string): boolean;
};

export type ProviderRequestInput = {
  prompt: string;
  model: string;
  maxOutputTokens: number;
  token: string;
  /** Scheme and host the request goes to; the provider's own `base` unless a test overrides it. */
  base: string;
};

export type ProviderRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
};

/** One decoded stream event. Model text is only ever a plain string, never markup. */
export type ProviderEvent =
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; message: string }
  | { type: "dropped" };

/** Everything provider-specific lives behind this interface, one adapter per provider. */
export interface AiProvider {
  readonly id: string;
  readonly label: string;
  readonly group: ProviderGroup;
  /** Default base URL requests go to. */
  readonly base: string;
  /** Present when the user may change the base URL. */
  readonly userBase?: UserBase;
  /** Every `optional_host_permissions` entry this provider can ever need. */
  readonly origins: readonly string[];
  /** The entries requested when turned on for `base`: only the one host it reaches. */
  originsFor(base: string): readonly string[];
  /** Local servers often need no key. */
  readonly tokenOptional: boolean;
  readonly defaultModel: string;
  /** Forwards data to a model provider of its own choosing. */
  readonly thirdParty: boolean;
  /** The token only ever travels in these headers, never in a URL or body; none when empty. */
  authHeaders(token: string): Record<string, string>;
  buildRequest(input: ProviderRequestInput): ProviderRequest;
  /** Decodes one Server-Sent Event of this provider's stream. */
  parseEvent(event: SseEvent): ProviderEvent[];
}
