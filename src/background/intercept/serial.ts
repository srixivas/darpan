/** Runs async operations one at a time, in call order; a failure does not block the next. */
export function createSerial(): <T = void>(fn: () => Promise<T>) => Promise<T> {
  let ops: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = ops.then(fn);
    ops = run.catch(() => undefined);
    return run;
  };
}
