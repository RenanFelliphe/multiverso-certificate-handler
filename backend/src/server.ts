// server.ts
// HTTP API used by the web interface (frontend/).
//
// Every route except /api/health requires login (auth.ts): a Supabase
// access token in `Authorization: Bearer …`.
//
// Generating, splitting and merging run as chunked jobs (jobs/engine.ts,
// docs/arquitetura/design.md §1):
//   POST /api/jobs/{generate|split|merge}  create → { id, partsTotal, nextPart… }
//   POST /api/jobs/:id/parts/:n            process part n (0-based)
//   POST /api/jobs/:id/assemble            join the parts → result + download link
//   GET  /api/jobs/:id                     progress / result
//   POST /api/jobs/:id/retry | /cancel
//
// Registration (catalog/routes.ts): /api/lists, /api/courses, /api/editions,
// /api/students.
//
// Persisted import (imports/routes.ts): /api/imports/analyze, /api/imports.
//
// Templates (templates/routes.ts): /api/templates, /api/template-assets,
// /api/fonts, /api/courses/:id/template, /api/editions/:id/template.
//
// Consultation (certificates/routes.ts, M8): /api/certificates (list,
// detail, correct, cancel, second copy, download) and /api/search.
// Student timeline, merge and the reversible deletion are in catalog/routes.ts.
//
// Signing batches (batches/routes.ts): /api/signing-batches — create from
// pending certificates, single PDF (job batch_generate), signed return
// (job signed_return), cancel (owner).
//
// Tools with the database (M10): POST /api/jobs/generate with
// `source: "database"` (certificates by filters or ids), merge `order`
// entries `{ certificate: id }`, split names recognized in the database,
// POST /api/jobs/bulk-download (ZIP of the signed ones of a course or
// edition). History, presets, preview recognition and list exports in
// tools/routes.ts (/api/tool-runs, /api/tool-presets, /api/tools/recognize,
// /api/exports/:kind).
//
// Analysis (M11, dashboards/routes.ts): /api/dashboards/{courses|students},
// /api/home (pending items of the start screen) and
// /api/editions/:id/report (edition report, PDF).
//
// Settings (M12, settings/routes.ts, owner): /api/users (invite, level,
// deactivate), /api/audit-log (filters, facets, export). Deleted items:
// GET /api/deleted in catalog/routes.ts.
//
// Usage:
//   pnpm dev:api   (needs backend/.env — see backend/.env.example)

import { spawnSync } from 'child_process';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { parseSplitConfig } from '@certificados/page-planner';
import { audit } from './audit';
import { dbProfileStore, requireAuth, supabaseTokenVerifier, type AuthOptions, type AuthUser } from './auth';
import { catalogRouter } from './catalog/routes';
import { dashboardsRouter } from './dashboards/routes';
import { certificatesRouter } from './certificates/routes';
import { generateCertificate } from './certificateGenerator';
import config from './config';
import { createPostgresDb, type Db } from './db';
import { translateDbError } from './dbErrors';
import { loadEnv, type Env } from './env';
import { UserError } from './errors';
import { supabaseFileStore, type FileStore } from './fileStore';
import { createJobEngine, type JobEngine } from './jobs/engine';
import { prepareGenerate, toolGenerateHandler } from './jobs/generateJob';
import { mergeHandler, prepareMerge } from './jobs/mergeJob';
import { dbJobRepository } from './jobs/repository';
import { prepareSplit, splitHandler } from './jobs/splitJob';
import { recognizeNameCourse } from './certificateReader';
import { bulkDownloadHandler, prepareBulkDownload, prepareDbGenerate } from './tools/dbJobs';
import { cleanupToolRuns, dbRunRecorder } from './tools/history';
import { combinedRecognizer, dbRecognizer } from './tools/recognizer';
import { toolsRouter } from './tools/routes';
import { rateLimitPerUser } from './rateLimit';
import { analyzeCsv, GeneratedFile, parseStudentInput } from './services';
import { createServiceClient } from './supabase';
import { importsRouter } from './imports/routes';
import { googleFonts, type GoogleFonts } from './templates/googleFonts';
import { templatesRouter } from './templates/routes';
import { dbResources } from './templates/resources';
import { batchGenerateHandler } from './batches/generateJob';
import { batchesRouter } from './batches/routes';
import { signedReturnHandler } from './batches/signedJob';
import { settingsRouter } from './settings/routes';
import { supabaseDirectory, type UserDirectory } from './settings/users';

/**
 * Every kind of chunked job: the tools (generator and merge also read
 * certificates of the database), the bulk download and the signing batch
 * work (database + buckets).
 */
export function jobHandlers(deps: { db: Db; certificateFiles: FileStore; templateFiles: FileStore }) {
  const resources = dbResources(deps.db, deps.templateFiles);
  const certificates = { db: deps.db, certificateFiles: deps.certificateFiles, resources };
  return [
    toolGenerateHandler(certificates),
    splitHandler,
    mergeHandler(certificates),
    bulkDownloadHandler(certificates),
    batchGenerateHandler({ db: deps.db, certificateFiles: deps.certificateFiles, resources }),
    signedReturnHandler({ db: deps.db, certificateFiles: deps.certificateFiles }),
  ];
}

export interface AppDeps {
  db: Db;
  auth: AuthOptions;
  jobs: JobEngine;
  maxUploadMb: number;
  chunkSizes: Env['chunkSizes'];
  rateLimitPerMinute: number;
  jobRetentionDays: number;
  /** Start screen: batches awaiting signature longer than this are flagged (default 7). */
  staleBatchDays?: number;
  /** Bucket `template-assets`: images, PDF backgrounds and fonts of the templates. */
  templateFiles: FileStore;
  /** Bucket `certificates`: batch PDFs, signed returns and final certificates. */
  certificateFiles: FileStore;
  /** Bucket `tool-outputs`: job files and the results kept in the history. */
  toolFiles: FileStore;
  /** Supabase Auth admin API: invite users, keep their level and block deactivated ones. */
  users: UserDirectory;
  /** Web interface address for the invite links (APP_URL); null = the owner's browser origin. */
  appUrl?: string | null;
  /** Google Fonts catalog (GOOGLE_FONTS_API_KEY); null/absent = the editor only takes uploaded files. */
  googleFonts?: GoogleFonts | null;
}

// multer decodes multipart file names as latin1; browsers send UTF-8.
// Re-decode, unless the bytes weren't UTF-8 after all.
function originalName(file: Express.Multer.File): string {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return decoded.includes('�') ? file.originalname : decoded;
}

/** Multipart fields arrive as text: JSON values are sent stringified. */
function parseJsonField(value: unknown, field: string): unknown {
  if (typeof value !== 'string') throw new UserError(`envie o campo "${field}"`);
  try {
    return JSON.parse(value);
  } catch {
    throw new UserError(`o campo "${field}" não é um JSON válido`);
  }
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

/** The logged-in user (requireAuth ran before every handler that calls this). */
const userOf = (req: Request): AuthUser => req.user!;

function sendFile(res: Response, file: GeneratedFile, disposition: 'inline' | 'attachment'): void {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${file.fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`
  );
  res.setHeader('Content-Length', String(file.bytes.length));
  res.end(Buffer.from(file.bytes));
}

function meView(user: AuthUser) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    aal: user.aal,
    mfa: { enrolled: user.mfaEnrolled, pending: user.mfaPending },
  };
}

export function createApp(deps: AppDeps): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20mb' }));

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: deps.maxUploadMb * 1024 * 1024 } });
  const rateLimit = rateLimitPerUser(deps.rateLimitPerMinute);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Who is logged in. Also answers while the 2FA step is pending, so the
  // front can send the user to it.
  app.get('/api/me', requireAuth(deps.auth, { allowPendingMfa: true }), rateLimit, (req, res) => {
    res.json(meView(userOf(req)));
  });

  // Everything below requires a complete login.
  app.use('/api', requireAuth(deps.auth), rateLimit);

  app.patch(
    '/api/me',
    wrap(async (req, res) => {
      const user = userOf(req);
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
      if (name.length < 2 || name.length > 120) throw new UserError('informe um nome entre 2 e 120 caracteres');
      await deps.db.tx(async (tx) => {
        await tx.query('update public.profiles set full_name = $2 where id = $1', [user.id, name]);
        await audit(tx, user, 'profile.update_name', 'profile', user.id, { from: user.name, to: name });
      });
      res.json(meView({ ...user, name }));
    })
  );

  app.get('/api/config', (_req, res) => {
    res.json({
      paragraphTemplate: config.paragraph.template,
      signature: { name: config.signature.name, role: config.signature.role },
      maxUploadMb: deps.maxUploadMb,
      jobRetentionDays: deps.jobRetentionDays,
    });
  });

  // Read the CSV and return the students (with per-student problems).
  app.post(
    '/api/csv/analyze',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o arquivo CSV no campo "file"');
      const analysis = await analyzeCsv(req.file.buffer);
      res.json({ fileName: originalName(req.file), ...analysis });
    })
  );

  // Preview of one certificate (PDF shown inline).
  app.post(
    '/api/certificates/preview',
    wrap(async (req, res) => {
      let student;
      try {
        student = parseStudentInput(req.body?.student);
      } catch (err) {
        throw new UserError((err as Error).message);
      }
      const bytes = await generateCertificate(student).catch((err: Error) => {
        throw new UserError(err.message, 422);
      });
      sendFile(res, { bytes, fileName: 'previa.pdf', contentType: 'application/pdf' }, 'inline');
    })
  );

  // -------------------------------------------------------------------
  // Chunked jobs
  // -------------------------------------------------------------------

  // Generator (design §4):
  //   CSV       { students, format: "merged" | "zip", sourceFileName? }
  //   database  { source: "database", certificateIds? | filters?, format, order?: "name" | "course" | "manual" }
  app.post(
    '/api/jobs/generate',
    wrap(async (req, res) => {
      const prepared =
        req.body?.source === 'database'
          ? await prepareDbGenerate(deps.db, req.body, deps.chunkSizes.generate)
          : prepareGenerate(req.body, deps.chunkSizes.generate);
      res.status(201).json(await deps.jobs.create(userOf(req), 'tool_generate', prepared));
    })
  );

  // Bulk download (C8): { course } or { edition } → ZIP of the signed certificates, folders Curso/Edição/.
  app.post(
    '/api/jobs/bulk-download',
    wrap(async (req, res) => {
      const prepared = await prepareBulkDownload(deps.db, req.body, deps.chunkSizes.bulk);
      res.status(201).json(await deps.jobs.create(userOf(req), 'bulk_download', prepared));
    })
  );

  // Split tool (docs/ferramentas-pdf/design.md §5): multipart `file` + `config`.
  app.post(
    '/api/jobs/split',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o PDF no campo "file"');
      const parsed = parseSplitConfig(parseJsonField(req.body?.config, 'config'));
      if ('error' in parsed) throw new UserError(parsed.error);
      // Names: students and courses of the database first (F7), then the template paragraph.
      const recognize =
        parsed.config.naming.kind === 'recognize' ? combinedRecognizer(await dbRecognizer(deps.db), recognizeNameCourse) : undefined;
      const prepared = await prepareSplit(req.file.buffer, originalName(req.file), parsed.config, deps.chunkSizes.split, {
        recognize,
      });
      res.status(201).json(await deps.jobs.create(userOf(req), 'tool_split', prepared));
    })
  );

  // Merge tool (design §6): multipart `files`, `order` (indices of the
  // files, repeats allowed, and/or `{ certificate: id }` of the database)
  // and `fileName`.
  app.post(
    '/api/jobs/merge',
    upload.array('files'),
    wrap(async (req, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      const order = req.body?.order === undefined ? undefined : parseJsonField(req.body.order, 'order');
      if (order !== undefined && !Array.isArray(order)) throw new UserError('"order" precisa ser uma lista');
      if (files.length === 0 && order === undefined) throw new UserError('envie pelo menos um PDF no campo "files"');
      const prepared = await prepareMerge(
        files.map((f) => ({ name: originalName(f), bytes: f.buffer })),
        order as unknown[] | undefined,
        req.body?.fileName,
        deps.chunkSizes.merge,
        deps.db
      );
      res.status(201).json(await deps.jobs.create(userOf(req), 'tool_merge', prepared));
    })
  );

  app.get(
    '/api/jobs/:id',
    wrap(async (req, res) => {
      res.json(await deps.jobs.get(userOf(req), String(req.params.id)));
    })
  );

  app.post(
    '/api/jobs/:id/parts/:n',
    wrap(async (req, res) => {
      const index = Number(req.params.n);
      if (!Number.isInteger(index)) throw new UserError('número de parte inválido');
      res.json(await deps.jobs.runPart(userOf(req), String(req.params.id), index));
    })
  );

  app.post(
    '/api/jobs/:id/assemble',
    wrap(async (req, res) => {
      res.json(await deps.jobs.assemble(userOf(req), String(req.params.id)));
    })
  );

  app.post(
    '/api/jobs/:id/retry',
    wrap(async (req, res) => {
      res.json(await deps.jobs.retry(userOf(req), String(req.params.id)));
    })
  );

  app.post(
    '/api/jobs/:id/cancel',
    wrap(async (req, res) => {
      res.json(await deps.jobs.cancel(userOf(req), String(req.params.id)));
    })
  );

  // Registration: lists, courses, editions, students (catalog/routes.ts).
  app.use('/api', catalogRouter(deps.db));
  app.use('/api', certificatesRouter(deps.db, deps.certificateFiles));
  app.use('/api', importsRouter(deps.db, upload, dbResources(deps.db, deps.templateFiles)));
  app.use('/api', templatesRouter(deps.db, deps.templateFiles, upload, deps.googleFonts ?? null));
  app.use(
    '/api',
    batchesRouter({
      db: deps.db,
      jobs: deps.jobs,
      certificateFiles: deps.certificateFiles,
      resources: dbResources(deps.db, deps.templateFiles),
      chunkSize: deps.chunkSizes.generate,
      upload,
    })
  );
  app.use('/api', toolsRouter(deps.db, deps.toolFiles));
  app.use('/api', dashboardsRouter(deps.db, { staleBatchDays: deps.staleBatchDays ?? 7 }));
  app.use('/api', settingsRouter({ db: deps.db, directory: deps.users, appUrl: deps.appUrl ?? null }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'rota não encontrada' });
  });

  // Error handler: user errors keep their message (and code); database
  // rule violations are translated; anything else is logged and reported.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE' ? `arquivo maior que o limite de ${deps.maxUploadMb} MB` : err.message;
      res.status(400).json({ error: message });
      return;
    }
    const known = err instanceof UserError ? err : translateDbError(err);
    if (known) {
      if (known.status >= 500) console.error(err);
      res.status(known.status).json({ ...(known.details ?? {}), error: known.message, ...(known.code ? { code: known.code } : {}) });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'corpo da requisição inválido (JSON malformado)' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: (err as Error)?.message || 'erro interno' });
  });

  return app;
}

// ---------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------

function loadDotEnv(): void {
  try {
    process.loadEnvFile(path.join(__dirname, '..', '.env'));
  } catch {
    // no backend/.env: the variables may come from the environment itself
  }
}

function checkQpdf(): void {
  const result = spawnSync('qpdf', ['--version'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    console.warn('AVISO: qpdf não encontrado — PDFs assinados (criptografados) não poderão ser lidos.');
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const env = loadEnv();
  checkQpdf();

  const db = createPostgresDb(env.databaseUrl);
  const supabase = createServiceClient(env.supabaseUrl, env.supabaseServiceRoleKey);

  // Fail fast when the database isn't reachable or the schema isn't applied.
  const [{ owners }] = await db.query<{ owners: number }>(
    "select count(*)::int as owners from public.profiles where role = 'owner' and active"
  );
  if (owners === 0) console.warn('AVISO: nenhum owner ativo em public.profiles — veja a fase 1 do plano do banco.');

  const templateFiles = supabaseFileStore(supabase, 'template-assets');
  const certificateFiles = supabaseFileStore(supabase, 'certificates');
  const toolFiles = supabaseFileStore(supabase, 'tool-outputs');
  const jobs = createJobEngine({
    repository: dbJobRepository(db),
    store: toolFiles,
    handlers: jobHandlers({ db, certificateFiles, templateFiles }),
    recorder: dbRunRecorder(db, env.jobRetentionDays),
  });

  const app = createApp({
    db,
    auth: { verifier: supabaseTokenVerifier(supabase), profiles: dbProfileStore(db), sessionMaxHours: env.sessionMaxHours },
    jobs,
    maxUploadMb: env.maxUploadMb,
    chunkSizes: env.chunkSizes,
    rateLimitPerMinute: env.rateLimitPerMinute,
    jobRetentionDays: env.jobRetentionDays,
    staleBatchDays: env.staleBatchDays,
    templateFiles,
    certificateFiles,
    toolFiles,
    users: supabaseDirectory(supabase),
    appUrl: env.appUrl,
    googleFonts: env.googleFontsApiKey ? googleFonts({ apiKey: env.googleFontsApiKey }) : null,
  });
  if (!env.googleFontsApiKey) console.log('Google Fonts: sem GOOGLE_FONTS_API_KEY — a busca de fontes no editor fica desligada.');

  // Abandoned/old jobs and expired history files: at startup and daily
  // (both idempotent; a failure is logged and retried the next day).
  const cleanup = async () => {
    try {
      const { cleaned, errors } = await jobs.cleanup(env.jobRetentionDays);
      if (cleaned || errors) console.log(`limpeza de trabalhos: ${cleaned} limpo(s), ${errors} erro(s)`);
    } catch (err) {
      console.error(`limpeza de trabalhos falhou: ${(err as Error).message}`);
    }
    try {
      const { cleaned, errors } = await cleanupToolRuns(db, toolFiles);
      if (cleaned || errors) console.log(`limpeza do histórico: ${cleaned} arquivo(s) expirado(s), ${errors} erro(s)`);
      if (errors) console.error('ALERTA: arquivos do histórico não foram apagados no prazo; veja os erros acima');
    } catch (err) {
      console.error(`limpeza do histórico falhou: ${(err as Error).message}`);
    }
  };
  void cleanup();
  setInterval(cleanup, 24 * 3_600_000).unref();

  app.listen(env.port, () => {
    console.log(`API de certificados ouvindo em http://localhost:${env.port}`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`A API não subiu: ${(err as Error).message}`);
    process.exit(1);
  });
}
