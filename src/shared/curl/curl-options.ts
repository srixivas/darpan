// Long flags that only affect output or transport; they never change the request we build.
const NOOP_LONG = new Set([
  "--compressed",
  "--include",
  "--silent",
  "--show-error",
  "--verbose",
  "--insecure",
  "--location",
  "--http1.1",
  "--http2",
]);
const NOOP_SHORT = new Set(["i", "s", "S", "v", "k", "L"]);

/** True for `--include`, `-k`, and clusters of no-op short flags such as `-sSL`. */
export function isNoopFlag(arg: string): boolean {
  if (NOOP_LONG.has(arg)) return true;
  return /^-[a-zA-Z]+$/.test(arg) && [...arg.slice(1)].every((c) => NOOP_SHORT.has(c));
}

export const OPTIONS = new Map<string, string>([
  ["-X", "request"],
  ["--request", "request"],
  ["-H", "header"],
  ["--header", "header"],
  ["--url", "url"],
  ["-d", "data"],
  ["--data", "data"],
  ["--data-ascii", "data"],
  ["--data-raw", "data-raw"],
  ["--data-binary", "binary"],
  ["--data-urlencode", "urlencode"],
  ["-b", "cookie"],
  ["--cookie", "cookie"],
  ["-A", "agent"],
  ["--user-agent", "agent"],
  ["-e", "referer"],
  ["--referer", "referer"],
  ["-u", "user"],
  ["--user", "user"],
]);
