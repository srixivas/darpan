/// <reference lib="webworker" />
// Runs `re:` patterns off the UI thread so a pattern that backtracks badly can be abandoned by
// terminating this worker instead of freezing History.
import type { RegexReply, RegexRequest } from "./regex-runner";

self.onmessage = (e: MessageEvent<RegexRequest>): void => {
  const { id, source, inputs } = e.data;
  let reply: RegexReply;
  try {
    const re = new RegExp(source, "i");
    reply = { id, results: inputs.map((s) => re.test(s)) };
  } catch {
    reply = { id, results: inputs.map(() => false) };
  }
  self.postMessage(reply);
};
