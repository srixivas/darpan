export type Preset = {
  readonly id: string;
  /** Short label for buttons and menus. */
  readonly label: string;
  readonly question: string;
};

export const PRESETS: readonly Preset[] = [
  {
    id: "explain",
    label: "Explain this exchange",
    question: "Explain what this request and its response do, step by step.",
  },
  {
    id: "auth-summary",
    label: "Summarize auth and session handling",
    question:
      "Summarize how authentication and session state are handled across these requests: " +
      "which headers, cookies or tokens carry identity, and how they change between requests.",
  },
  {
    id: "next-checks",
    label: "What to test next on this endpoint",
    question:
      "I am authorized to test this application. Suggest what to check next on this endpoint " +
      "(for example access control, input validation and session handling) and explain why.",
  },
];
