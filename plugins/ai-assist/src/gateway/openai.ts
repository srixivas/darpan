import { openAiCompatibleProvider } from "./openai-compatible";

export const openai = openAiCompatibleProvider({
  id: "openai",
  label: "OpenAI",
  group: "cloud",
  base: "https://api.openai.com",
  origins: ["https://api.openai.com/*"],
  path: "/v1/chat/completions",
  defaultModel: "gpt-4.1-mini",
  thirdParty: false,
  outputCapField: "max_completion_tokens",
});
