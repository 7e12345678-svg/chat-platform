/**
 * try/catch as a function call.
 *
 * The React Compiler can't compile components whose handlers
 * use try/catch with conditions inside (it then skips the whole
 * component). Handlers call attempt() instead.
 *
 * Resolves with what run() returns, or with what recover()
 * returns for the error.
 */
export async function attempt<T, C = undefined>(
  run: () => Promise<T>,
  recover: (error: unknown) => C | Promise<C>,
): Promise<T | C> {
  try {
    return await run();
  } catch (error) {
    return await recover(error);
  }
}
