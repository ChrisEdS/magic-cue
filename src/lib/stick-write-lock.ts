/**
 * One stick mutation at a time inside this app. Nested calls from the same
 * write (batch, then one track) reuse the outer lock instead of waiting on it.
 */

let chain: Promise<unknown> = Promise.resolve();
let depth = 0;

export function withStickWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  if (depth > 0) {
    depth += 1;
    return fn().finally(() => {
      depth -= 1;
    });
  }
  const run = chain.then(async () => {
    depth = 1;
    try {
      return await fn();
    } finally {
      depth = 0;
    }
  }, async () => {
    depth = 1;
    try {
      return await fn();
    } finally {
      depth = 0;
    }
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Tests only. */
export function resetStickWriteLockForTests(): void {
  chain = Promise.resolve();
  depth = 0;
}
