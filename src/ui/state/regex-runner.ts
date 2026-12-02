export type RegexRequest = { id: number; source: string; inputs: string[] };
export type RegexReply = { id: number; results: boolean[] };

/** The slice of `Worker` the runner uses, so tests can fake it. */
export type WorkerLike = {
  postMessage(message: RegexRequest): void;
  terminate(): void;
  onmessage: ((e: { data: RegexReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
};

export type RegexRunner = {
  /** Resolves with one answer per input, or "timeout" after the worker was terminated. */
  test(source: string, inputs: string[]): Promise<boolean[] | "timeout">;
};

export const REGEX_BUDGET_MS = 200;

/**
 * Runs patterns in one lazily created worker. A pass that exceeds the budget terminates the worker
 * (the only way to stop a backtracking regex) and the next pass starts a fresh one.
 */
export function createRegexRunner(
  make: () => WorkerLike,
  budgetMs: number = REGEX_BUDGET_MS,
): RegexRunner {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  let chain: Promise<unknown> = Promise.resolve();

  const run = (source: string, inputs: string[]): Promise<boolean[] | "timeout"> =>
    new Promise((resolve) => {
      const w = (worker ??= make());
      const id = nextId++;
      const finish = (v: boolean[] | "timeout"): void => {
        clearTimeout(timer);
        w.onmessage = null;
        w.onerror = null;
        resolve(v);
      };
      const timer = setTimeout(() => {
        w.terminate();
        if (worker === w) worker = null;
        finish("timeout");
      }, budgetMs);
      w.onmessage = (e) => {
        if (e.data.id === id) finish(e.data.results);
      };
      w.onerror = () => {
        w.terminate();
        if (worker === w) worker = null;
        finish("timeout");
      };
      w.postMessage({ id, source, inputs });
    });

  return {
    test(source, inputs) {
      const result = chain.then(() => run(source, inputs));
      chain = result;
      return result;
    },
  };
}

/** The real runner: a module worker bundled with the UI, loaded from the extension origin. */
export const browserRegexRunner = (): RegexRunner =>
  createRegexRunner(
    () =>
      new Worker(new URL("./regex-worker.ts", import.meta.url), {
        type: "module",
      }) as unknown as WorkerLike,
  );
