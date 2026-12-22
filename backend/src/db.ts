// db.ts
// Data connection. Plain SQL with numbered parameters ($1, $2...) behind a
// tiny interface, so the same repositories run on the real database
// (`postgres` driver, Supabase pooler) and, in the tests, on an in-memory
// Postgres (PGlite) loaded with the real migrations.
//
// Why a SQL driver and not supabase-js for data: importing, creating a
// signing batch and the signed return need transactions (all or nothing).

import postgres from 'postgres';

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Runs `fn` in a transaction: commits when it resolves, rolls back when it throws. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

type PgParam = postgres.ParameterOrJSON<never>;

function wrapSql(sql: postgres.Sql | postgres.TransactionSql, root: postgres.Sql | null): Db {
  return {
    async query<T>(text: string, params: unknown[] = []) {
      const rows = await sql.unsafe(text, params as PgParam[]);
      return rows as unknown as T[];
    },
    async tx<T>(fn: (db: Db) => Promise<T>) {
      if (!root) {
        // Already inside a transaction: nest with a savepoint.
        return (await (sql as postgres.TransactionSql).savepoint((inner) => fn(wrapSql(inner, null)))) as T;
      }
      return (await root.begin((inner) => fn(wrapSql(inner, null)))) as T;
    },
  };
}

export interface PostgresDb extends Db {
  close(): Promise<void>;
}

/**
 * json/jsonb parameters. The repositories send JSON already as text
 * (`$1::jsonb` with JSON.stringify(value)); the driver's default
 * serializer stringifies again, so the database stored a JSON *string*
 * ("{\"a\":1}") instead of the object — breaking `jsonb_typeof(...) =
 * 'object'` checks and every `details ->> 'x'`. Text goes through as is
 * (what Postgres, and PGlite in the tests, do with it); anything else is
 * stringified.
 */
export function serializeJsonParam(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function createPostgresDb(databaseUrl: string): PostgresDb {
  const sql = postgres(databaseUrl, {
    types: {
      json: { to: 114, from: [114, 3802], serialize: serializeJsonParam, parse: (x: string) => JSON.parse(x) },
    },
    // The Supabase pooler in transaction mode doesn't support prepared statements.
    prepare: false,
    max: 10,
    idle_timeout: 30,
    connect_timeout: 15,
    onnotice: () => {},
  });
  return { ...wrapSql(sql, sql), close: () => sql.end({ timeout: 5 }) };
}
