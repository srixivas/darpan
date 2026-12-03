import { RESPONSE_MODES, type ResponseMode } from "../dto";

export type StartupTogglesInput = {
  requests?: unknown;
  responses?: unknown;
  responseMode?: unknown;
};

export type NormalizedStartupToggles = {
  requests: boolean;
  responses: boolean;
  responseMode: ResponseMode;
  resumeBanner: boolean;
};

const DEFAULT_STARTUP_TOGGLES: NormalizedStartupToggles = {
  requests: false,
  responses: false,
  responseMode: "marked",
  resumeBanner: false,
};

const isResponseMode = (v: unknown): v is ResponseMode =>
  typeof v === "string" && RESPONSE_MODES.some((m) => m === v);

/**
 * Normalizes persisted intercept toggles for either a browser startup or a service-worker restart.
 * On browser startup, `requests: true` is reset to `false` and `resumeBanner` is set so the user
 * can explicitly resume interception; on a service-worker restart, the current wish is preserved.
 */
export function normalizeStartupToggles(
  stored: unknown,
  browserStartup: boolean,
): NormalizedStartupToggles {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    return { ...DEFAULT_STARTUP_TOGGLES };
  }
  const input = stored as StartupTogglesInput;
  if (typeof input.requests !== "boolean") {
    return { ...DEFAULT_STARTUP_TOGGLES };
  }
  if (input.responses !== undefined && typeof input.responses !== "boolean") {
    return { ...DEFAULT_STARTUP_TOGGLES };
  }
  if (input.responseMode !== undefined && !isResponseMode(input.responseMode)) {
    return { ...DEFAULT_STARTUP_TOGGLES };
  }

  const responseMode: ResponseMode =
    input.responseMode ?? (input.responses === true ? "all" : "marked");
  const responses = responseMode === "all";

  if (browserStartup) {
    return {
      requests: false,
      responses,
      responseMode,
      resumeBanner: input.requests,
    };
  }

  return {
    requests: input.requests,
    responses,
    responseMode,
    resumeBanner: false,
  };
}
