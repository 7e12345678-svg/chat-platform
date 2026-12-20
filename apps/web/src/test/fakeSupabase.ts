/**
 * Minimal chainable fake of the Supabase query builder for
 * route unit tests. Every awaited query is recorded in `calls`
 * and answered by the `respond` callback.
 *
 * Example:
 *   const fake = createFakeSupabase((query) => {
 *     if (query.table === "profiles") return { data: [], error: null };
 *     return { data: null, error: null };
 *   });
 */

export type FakeOperation =
  | "select"
  | "insert"
  | "update"
  | "delete"
  | "upsert"
  | "rpc";

export interface FakeQuery {
  table: string;
  operation: FakeOperation;
  columns?: string;
  payload?: unknown;
  options?: unknown;
  /** [method, column, value], e.g. ["eq", "user_id", "u1"]. */
  filters: [string, string, unknown][];
  single?: "single" | "maybeSingle";
}

export interface FakeResult {
  data: unknown;
  error: { message: string; code?: string } | null;
  /** For select(..., { count: "exact" }). */
  count?: number | null;
}

export function createFakeSupabase(
  respond: (query: FakeQuery) => FakeResult,
) {
  const calls: FakeQuery[] = [];

  const from = (table: string) => {
    const query: FakeQuery = { table, operation: "select", filters: [] };

    const filter =
      (method: string) =>
      (column: string, value?: unknown) => {
        query.filters.push([method, column, value]);
        return builder;
      };

    const builder = {
      select(columns?: string, options?: unknown) {
        query.columns ??= columns;
        query.options ??= options;
        return builder;
      },
      insert(payload: unknown) {
        query.operation = "insert";
        query.payload = payload;
        return builder;
      },
      update(payload: unknown) {
        query.operation = "update";
        query.payload = payload;
        return builder;
      },
      upsert(payload: unknown, options?: unknown) {
        query.operation = "upsert";
        query.payload = payload;
        query.options = options;
        return builder;
      },
      delete() {
        query.operation = "delete";
        return builder;
      },
      eq: filter("eq"),
      neq: filter("neq"),
      is: filter("is"),
      // Recorded twice: ["not", column, operator] and ["not:<op>", column, value].
      not: (column: string, operator: string, value?: unknown) => {
        query.filters.push(["not", column, operator]);
        query.filters.push([`not:${operator}`, column, value]);
        return builder;
      },
      or: (expression: string) => filter("or")("", expression),
      in: filter("in"),
      ilike: filter("ilike"),
      lt: filter("lt"),
      lte: filter("lte"),
      gt: filter("gt"),
      gte: filter("gte"),
      textSearch: filter("textSearch"),
      contains: filter("contains"),
      filter: (column: string, operator: string, value: unknown) => filter(`filter:${operator}`)(column, value),
      order: filter("order"),
      limit: (count: number) => filter("limit")("", count),
      single() {
        query.single = "single";
        return builder;
      },
      maybeSingle() {
        query.single = "maybeSingle";
        return builder;
      },
      then<T>(
        onFulfilled: (value: FakeResult) => T,
        onRejected?: (reason: unknown) => T,
      ) {
        calls.push(query);
        return Promise.resolve()
          .then(() => respond(query))
          .then(onFulfilled, onRejected);
      },
    };

    return builder;
  };

  /** supabase.rpc(name, args): recorded with table "rpc:<name>". */
  const rpc = (name: string, args?: unknown) => {
    const query: FakeQuery = {
      table: `rpc:${name}`,
      operation: "rpc",
      payload: args,
      filters: [],
    };

    return {
      then<T>(
        onFulfilled: (value: FakeResult) => T,
        onRejected?: (reason: unknown) => T,
      ) {
        calls.push(query);
        return Promise.resolve()
          .then(() => respond(query))
          .then(onFulfilled, onRejected);
      },
    };
  };

  return {
    client: { from, rpc },
    calls,
  };
}

/** Value of the first filter with this method and column. */
export function filterValue(
  query: FakeQuery,
  method: string,
  column: string,
): unknown {
  return query.filters.find(([m, c]) => m === method && c === column)?.[2];
}
