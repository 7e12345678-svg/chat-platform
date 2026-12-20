/** A database next to the server answers in a few ms. */
const SLOW_MS = 500;

/**
 * "/rest/v1/messages?content=…" → "messages". Filters, ids and file
 * names stay out of the log: they belong to people.
 */
function whatWasAsked(address: string): string {
  const [service, , ...rest] = new URL(address).pathname.split("/").filter(Boolean);
  return service === "rest" ? rest.join("/") : service;
}

/**
 * `fetch` for the server's Supabase clients. Requests that take long
 * go to the server log (Vercel → Logs, search "Slow database"), so it
 * shows which table needs an index or a smaller question.
 */
export const timedFetch: typeof fetch = async (input, init) => {
  const started = performance.now();

  try {
    return await fetch(input, init);
  } finally {
    const ms = Math.round(performance.now() - started);

    if (ms >= SLOW_MS) {
      const request = input instanceof Request ? input : null;
      const method = init?.method ?? request?.method ?? "GET";
      console.warn(`Slow database request: ${method} ${whatWasAsked(request?.url ?? String(input))} took ${ms} ms`);
    }
  }
};
