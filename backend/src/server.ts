// server.ts
// HTTP API used by the web interface (frontend/). Wraps services.ts.
//
// Every operation that produces a file answers with a JSON summary plus a
// `download` link (GET /api/downloads/:id). The generated files are kept
// in memory for DOWNLOAD_TTL_MINUTES — a temporary stand-in until the
// project gets a database / object storage.
//
// Usage:
//   npm run dev     (compile + start, default port 4000; PORT=... to change)

import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { parseSplitConfig } from '@certificados/page-planner';
import { analyzeCsv, generateCertificates, GeneratedFile, mergeUploadedPdfs, parseStudentInput, splitPdf } from './services';
import { generateCertificate } from './certificateGenerator';
import config from './config';
import { UserError } from './errors';

const PORT = Number(process.env.PORT) || 4000;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 200;
const DOWNLOAD_TTL_MINUTES = Number(process.env.DOWNLOAD_TTL_MINUTES) || 60;

// ---------------------------------------------------------------------
// Temporary download store
// ---------------------------------------------------------------------

interface StoredFile extends GeneratedFile {
  expiresAt: number;
}

const downloads = new Map<string, StoredFile>();

function storeDownload(file: GeneratedFile): { id: string; url: string; fileName: string; size: number } {
  const id = crypto.randomUUID();
  downloads.set(id, { ...file, expiresAt: Date.now() + DOWNLOAD_TTL_MINUTES * 60_000 });
  return { id, url: `/api/downloads/${id}`, fileName: file.fileName, size: file.bytes.length };
}

setInterval(() => {
  const now = Date.now();
  for (const [id, file] of downloads) {
    if (file.expiresAt <= now) downloads.delete(id);
  }
}, 60_000).unref();

// ---------------------------------------------------------------------
// App
// ---------------------------------------------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } });

// multer decodes multipart file names as latin1; browsers send UTF-8.
// Re-decode, unless the bytes weren't UTF-8 after all.
function originalName(file: Express.Multer.File): string {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? file.originalname : decoded;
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

function sendFile(res: Response, file: GeneratedFile, disposition: 'inline' | 'attachment'): void {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${file.fileName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`
  );
  res.setHeader('Content-Length', String(file.bytes.length));
  res.end(Buffer.from(file.bytes));
}

export function createApp(): express.Express {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      paragraphTemplate: config.paragraph.template,
      signature: { name: config.signature.name, role: config.signature.role },
      maxUploadMb: MAX_UPLOAD_MB,
      downloadTtlMinutes: DOWNLOAD_TTL_MINUTES,
    });
  });

  // 1. Read the CSV and return the students (with per-student problems).
  app.post(
    '/api/csv/analyze',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o arquivo CSV no campo "file"');
      const analysis = await analyzeCsv(req.file.buffer);
      res.json({ fileName: originalName(req.file), ...analysis });
    })
  );

  // 2a. Preview of one certificate (PDF shown inline).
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

  // 2b. Generate the certificates (merged PDF for signing, or ZIP).
  app.post(
    '/api/certificates/generate',
    wrap(async (req, res) => {
      const { students, format } = req.body ?? {};
      if (!Array.isArray(students) || students.length === 0) {
        throw new UserError('nenhum aluno selecionado');
      }
      if (format !== 'merged' && format !== 'zip') {
        throw new UserError('formato inválido (use "merged" ou "zip")');
      }
      let parsed;
      try {
        parsed = students.map(parseStudentInput);
      } catch (err) {
        throw new UserError((err as Error).message);
      }
      const result = await generateCertificates(parsed, format);
      res.json({
        successes: result.successes,
        failures: result.failures,
        download: result.file ? storeDownload(result.file) : null,
      });
    })
  );

  // Split tool (docs/ferramentas-pdf/design.md §5): any PDF, divided by
  // the configuration planned with @certificados/page-planner.
  app.post(
    '/api/tools/split',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o PDF no campo "file"');
      const parsed = parseSplitConfig(parseJsonField(req.body?.config, 'config'));
      if ('error' in parsed) throw new UserError(parsed.error);
      const fileName = originalName(req.file);
      const result = await splitPdf(req.file.buffer, fileName, parsed.config);
      res.json({
        fileName,
        totalPages: result.totalPages,
        output: parsed.config.output,
        files: result.files,
        detections: result.detections,
        warnings: result.warnings,
        download: storeDownload(result.file),
      });
    })
  );

  // Merge tool (design §6): the uploaded PDFs, in an explicit order
  // (`order` = indices into `files`, repeats allowed), into one PDF.
  app.post(
    '/api/tools/merge',
    upload.array('files'),
    wrap(async (req, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) throw new UserError('envie pelo menos um PDF no campo "files"');
      const order = req.body?.order === undefined ? undefined : parseJsonField(req.body.order, 'order');
      if (order !== undefined && !Array.isArray(order)) throw new UserError('"order" precisa ser uma lista de índices');
      const merged = await mergeUploadedPdfs(
        files.map((f) => ({ name: originalName(f), bytes: f.buffer })),
        order as number[] | undefined,
        req.body?.fileName
      );
      res.json({ count: merged.itemCount, pageCount: merged.pageCount, download: storeDownload(merged) });
    })
  );

  app.get('/api/downloads/:id', (req, res) => {
    const file = downloads.get(req.params.id);
    if (!file || file.expiresAt <= Date.now()) {
      res.status(404).json({ error: 'arquivo expirado ou inexistente — gere novamente' });
      return;
    }
    sendFile(res, file, req.query.inline === '1' ? 'inline' : 'attachment');
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'rota não encontrada' });
  });

  // Error handler: user errors keep their message; anything else is logged
  // and still reported (the messages from the PDF modules are descriptive).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE' ? `arquivo maior que o limite de ${MAX_UPLOAD_MB} MB` : err.message;
      res.status(400).json({ error: message });
      return;
    }
    if (err instanceof UserError) {
      res.status(err.status).json({ error: err.message });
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

if (require.main === module) {
  createApp().listen(PORT, () => {
    console.log(`API de certificados ouvindo em http://localhost:${PORT}`);
  });
}
