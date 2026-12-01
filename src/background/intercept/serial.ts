/** Runs async operations one at a time, in call order; a failure does not block the next. */
export function createSerial(): (fn: () => Promise<void>) => Promise<void> {
  let ops: Promise<void> = Promise.resolve();
  return (fn) => {
    const run = ops.then(fn);
    ops = run.catch(() => undefined);
    return run;
  };
}
