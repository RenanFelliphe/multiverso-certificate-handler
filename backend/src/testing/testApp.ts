// testing/testApp.ts
// The real API (createApp) on a random port, with the real schema (PGlite),
// an in-memory bucket and a fake Supabase Auth: tokens are whatever the
// test registers with `login`.

import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { dbProfileStore, type VerifiedToken } from '../auth';
import { memoryFileStore } from '../fileStore';
import { createJobEngine, type JobHandler } from '../jobs/engine';
import { dbJobRepository } from '../jobs/repository';
import { createApp, jobHandlers } from '../server';
import type { GoogleFonts } from '../templates/googleFonts';
import { dbRunRecorder } from '../tools/history';
import type { UserDirectory } from '../settings/users';
import { createTestDb, type TestDb } from './testDb';

export interface TestApp {
  db: TestDb;
  store: ReturnType<typeof memoryFileStore>;
  /** The template-assets bucket. */
  templateStore: ReturnType<typeof memoryFileStore>;
  /** The certificates bucket (batch PDFs, signed certificates). */
  certificateStore: ReturnType<typeof memoryFileStore>;
  /** Fake Supabase Auth admin API: every call it got, and a switch to make it fail. */
  directory: FakeDirectory;
  url: string;
  /** Registers a token for the user and returns it. */
  login(userId: string, claims?: Partial<Omit<VerifiedToken, 'userId'>>): string;
  /** fetch against the API, with the token (if given) as Bearer. */
  call(path: string, init?: RequestInit & { token?: string; json?: unknown }): Promise<{ status: number; body: any }>;
  close(): Promise<void>;
}

export interface FakeDirectory extends UserDirectory {
  calls: { op: 'invite' | 'setRole' | 'setBlocked'; args: unknown }[];
  /** When set, every call throws this message. */
  failWith: string | null;
}

/** Invites create the auth user (the trigger creates the profile), like Supabase does. */
function fakeDirectory(db: TestDb): FakeDirectory {
  const directory: FakeDirectory = {
    calls: [],
    failWith: null,
    async invite(input) {
      directory.calls.push({ op: 'invite', args: input });
      if (directory.failWith) throw new Error(directory.failWith);
      const [{ id }] = await db.query<{ id: string }>(
        'insert into auth.users (email, raw_user_meta_data, invited_at) values ($1, $2::jsonb, now()) returning id',
        [input.email, JSON.stringify({ full_name: input.name })]
      );
      return { id };
    },
    async setRole(id, role) {
      directory.calls.push({ op: 'setRole', args: { id, role } });
      if (directory.failWith) throw new Error(directory.failWith);
    },
    async setBlocked(id, blocked) {
      directory.calls.push({ op: 'setBlocked', args: { id, blocked } });
      if (directory.failWith) throw new Error(directory.failWith);
    },
  };
  return directory;
}

export async function startTestApp(
  options: { now?: () => number; chunk?: number; handlers?: JobHandler<never>[]; rateLimitPerMinute?: number; googleFonts?: GoogleFonts } = {}
): Promise<TestApp> {
  const db = await createTestDb();
  const store = memoryFileStore();
  const templateStore = memoryFileStore();
  const certificateStore = memoryFileStore();
  const tokens = new Map<string, VerifiedToken>();
  const now = options.now ?? Date.now;
  const chunk = options.chunk ?? 2;
  const directory = fakeDirectory(db);

  const app = createApp({
    db,
    auth: {
      verifier: { verify: async (token) => tokens.get(token) ?? null },
      profiles: dbProfileStore(db),
      sessionMaxHours: 12,
      now,
    },
    jobs: createJobEngine({
      repository: dbJobRepository(db),
      store,
      handlers: options.handlers ?? jobHandlers({ db, certificateFiles: certificateStore, templateFiles: templateStore }),
      recorder: dbRunRecorder(db, 7, now),
      now,
    }),
    maxUploadMb: 50,
    chunkSizes: { generate: chunk, split: chunk, merge: chunk, bulk: chunk },
    rateLimitPerMinute: options.rateLimitPerMinute ?? 10_000,
    jobRetentionDays: 7,
    templateFiles: templateStore,
    certificateFiles: certificateStore,
    toolFiles: store,
    users: directory,
    appUrl: 'http://app.teste.local',
    googleFonts: options.googleFonts ?? null,
  });

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let counter = 0;

  return {
    db,
    store,
    templateStore,
    certificateStore,
    directory,
    url,
    login(userId, claims = {}) {
      counter += 1;
      const token = `token-${counter}`;
      tokens.set(token, {
        userId,
        email: claims.email ?? `${userId}@teste.local`,
        aal: claims.aal ?? 'aal1',
        hasVerifiedFactor: claims.hasVerifiedFactor ?? false,
        authenticatedAt: claims.authenticatedAt === undefined ? now() : claims.authenticatedAt,
      });
      return token;
    },
    async call(path, init = {}) {
      const { token, json, ...rest } = init;
      const headers = new Headers(rest.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      let body = rest.body;
      if (json !== undefined) {
        headers.set('Content-Type', 'application/json');
        body = JSON.stringify(json);
      }
      const res = await fetch(`${url}${path}`, { ...rest, headers, body });
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // not JSON (e.g. a PDF)
      }
      return { status: res.status, body: parsed };
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}
