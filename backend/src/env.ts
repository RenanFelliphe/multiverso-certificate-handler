// env.ts
// Reads and validates the API's environment variables. The server refuses
// to start when a required one is missing (docs/banco-de-dados/plano-implementacao.md,
// fase 2). Secrets only ever come from the environment — never from code.

export interface Env {
  port: number;
  supabaseUrl: string;
  /** Full access key — backend only. */
  supabaseServiceRoleKey: string;
  /** Postgres connection (Supabase pooler, transaction mode). */
  databaseUrl: string;
  maxUploadMb: number;
  /** Items per part of a chunked job (docs/arquitetura/design.md §1). */
  chunkSizes: { generate: number; split: number; merge: number; bulk: number };
  /** A session older than this (since the login) is refused (§3). */
  sessionMaxHours: number;
  /** Requests per user per minute. */
  rateLimitPerMinute: number;
  /** Days a job's files are kept before the daily cleanup removes them. */
  jobRetentionDays: number;
  /** Start screen: a batch awaiting signature longer than this is flagged (design §8). */
  staleBatchDays: number;
  /** Address of the web interface (invite links land there); null = the owner's browser origin. */
  appUrl: string | null;
  /** Google Fonts Developer API key (font search in the editor); null = search off. */
  googleFontsApiKey: string | null;
}

const REQUIRED = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL'] as const;

function positiveNumber(source: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = source[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`variável de ambiente ${name} inválida: "${raw}" (esperado um número positivo)`);
  }
  return value;
}

function appUrl(source: NodeJS.ProcessEnv): string | null {
  const raw = source.APP_URL?.trim();
  if (!raw) return null;
  if (!/^https?:\/\/[^\s/]+\/*$/i.test(raw)) {
    throw new Error(`variável de ambiente APP_URL inválida: "${raw}" (esperado algo como https://certificados.exemplo.org)`);
  }
  return raw.replace(/\/+$/, '');
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const missing = REQUIRED.filter((name) => !source[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `variáveis de ambiente ausentes: ${missing.join(', ')}. ` +
        'Crie backend/.env a partir de backend/.env.example (veja docs/banco-de-dados/plano-implementacao.md, fase 1).'
    );
  }
  return {
    port: positiveNumber(source, 'PORT', 4000),
    supabaseUrl: source.SUPABASE_URL!.trim().replace(/\/+$/, ''),
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY!.trim(),
    databaseUrl: source.DATABASE_URL!.trim(),
    maxUploadMb: positiveNumber(source, 'MAX_UPLOAD_MB', 200),
    chunkSizes: {
      generate: Math.floor(positiveNumber(source, 'JOB_CHUNK_GENERATE', 25)),
      split: Math.floor(positiveNumber(source, 'JOB_CHUNK_SPLIT', 50)),
      merge: Math.floor(positiveNumber(source, 'JOB_CHUNK_MERGE', 10)),
      bulk: Math.floor(positiveNumber(source, 'JOB_CHUNK_BULK', 50)),
    },
    sessionMaxHours: positiveNumber(source, 'SESSION_MAX_HOURS', 12),
    rateLimitPerMinute: Math.floor(positiveNumber(source, 'RATE_LIMIT_PER_MINUTE', 300)),
    jobRetentionDays: positiveNumber(source, 'JOB_RETENTION_DAYS', 7),
    staleBatchDays: positiveNumber(source, 'BATCH_STALE_DAYS', 7),
    appUrl: appUrl(source),
    googleFontsApiKey: source.GOOGLE_FONTS_API_KEY?.trim() || null,
  };
}
