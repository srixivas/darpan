import { openAiCompatibleProvider } from "./openai-compatible";

const LOCAL_HOSTS = ["localhost", "127.0.0.1"] as const;

/**
 * A local server may only be `http://localhost[:<port>]` or `http://127.0.0.1[:<port>]` (no port
 * means 80; port 0 is refused), optionally with a path such as `/v1`. Any other host, credentials, a query or a fragment is refused, so
 * this setting can never send a prompt off the machine. Plain http only: those are the only local
 * host permissions the manifest declares.
 */
export function isValidLocalBaseUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    (LOCAL_HOSTS as readonly string[]).includes(url.hostname) &&
    url.port !== "0" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    !raw.includes("?") &&
    !raw.includes("#")
  );
}

/** The base URL without a trailing slash, so the endpoint path joins cleanly. */
export function normalizeLocalBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

const ORIGINS = ["http://localhost/*", "http://127.0.0.1/*"] as const;

export const LOCAL_PRESETS = [
  { label: "Ollama", url: "http://localhost:11434/v1" },
  { label: "LM Studio", url: "http://localhost:1234/v1" },
  { label: "llama.cpp server", url: "http://localhost:8080/v1" },
  { label: "vLLM", url: "http://localhost:8000/v1" },
] as const;

/** Any OpenAI-compatible server on this machine: Ollama, LM Studio, llama.cpp server, vLLM. */
export const local = openAiCompatibleProvider({
  id: "local",
  label: "Local server",
  group: "local",
  base: LOCAL_PRESETS[0].url,
  userBase: { presets: LOCAL_PRESETS, validate: isValidLocalBaseUrl },
  origins: ORIGINS,
  // Host permission patterns ignore the port, so one entry covers every port on that host.
  originsFor: (base) => {
    if (!isValidLocalBaseUrl(base)) return [];
    return [`http://${new URL(base).hostname}/*`];
  },
  tokenOptional: true,
  path: "/chat/completions",
  defaultModel: "llama3.2",
  thirdParty: false,
  outputCapField: "max_tokens",
});
