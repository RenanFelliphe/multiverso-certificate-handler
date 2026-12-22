// testing/testDb.ts
// In-memory Postgres (PGlite) with the real migrations, for the tests.
// What Supabase provides and the migrations rely on is simulated: the
// `auth.users` table, `storage.buckets`, the `extensions` schema and the
// anon/authenticated roles.

import fs from 'fs';
import path from 'path';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Db } from '../db';

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', '..', 'prisma', 'migrations');

const SUPABASE_STUBS = `
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    raw_app_meta_data jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    invited_at timestamptz,
    last_sign_in_at timestamptz,
    banned_until timestamptz
  );
  create table auth.mfa_factors (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    status text not null default 'unverified'
  );
  create schema storage;
  create table storage.buckets (
    id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]
  );
  create schema extensions;
  create extension pgcrypto with schema extensions;
  create role anon;
  create role authenticated;
`;

function wrap(conn: PGlite | Transaction): Db {
  return {
    async query<T>(text: string, params: unknown[] = []) {
      return (await conn.query<T>(text, params)).rows;
    },
    async tx<T>(fn: (db: Db) => Promise<T>) {
      if (!(conn instanceof PGlite)) return fn(wrap(conn));
      return conn.transaction((t) => fn(wrap(t)));
    },
  };
}

export interface TestDb extends Db {
  pg: PGlite;
  /** Creates an auth user (the trigger creates the profile) and returns its id. */
  createUser(options?: { role?: 'owner' | 'admin'; name?: string; active?: boolean }): Promise<string>;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  // The contrib extensions only ship as ES modules.
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const pg = new PGlite({ extensions: { pgcrypto, pg_trgm } });
  await pg.exec(SUPABASE_STUBS);
  for (const file of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
  const db = wrap(pg);
  let counter = 0;
  return {
    ...db,
    pg,
    async createUser({ role = 'admin', name = 'Pessoa Teste', active = true } = {}) {
      counter += 1;
      const [{ id }] = await db.query<{ id: string }>(
        `insert into auth.users (email, raw_user_meta_data, raw_app_meta_data)
         values ($1, $2::jsonb, $3::jsonb) returning id`,
        [`pessoa${counter}@teste.local`, JSON.stringify({ full_name: name }), JSON.stringify({ role })]
      );
      if (!active) await db.query('update public.profiles set active = false where id = $1', [id]);
      return id;
    },
    close: () => pg.close(),
  };
}
