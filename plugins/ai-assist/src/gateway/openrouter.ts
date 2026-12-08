import { openAiCompatibleProvider } from "./openai-compatible";

export const openrouter = openAiCompatibleProvider({
  id: "openrouter",
  label: "OpenRouter",
  group: "router",
  base: "https://openrouter.ai",
  origins: ["https://openrouter.ai/*"],
  path: "/api/v1/chat/completions",
  defaultModel: "openrouter/auto",
  thirdParty: true,
  outputCapField: "max_tokens",
});
