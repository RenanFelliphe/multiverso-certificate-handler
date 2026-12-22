// batches/routes.ts
// Signing batches (M7: plan B6, B7, T10). Mounted after requireAuth.
//
//   GET  /api/signing-batches?status=awaiting_signature|signed|canceled
//   GET  /api/signing-batches/candidates?courseId&editionId   pending certificates
//   POST /api/signing-batches            { certificateIds } → 201 { batch, job } (422 batch_blocked + problems)
//   GET  /api/signing-batches/:id        detail, certificates in PDF order, latest jobs
//   POST /api/signing-batches/:id/pdf    (re)start the generation job → job
//   GET  /api/signing-batches/:id/merged download link of the single PDF
//   POST /api/signing-batches/:id/signed multipart `file` → job (422 signed_mismatch + problems)
//   POST /api/signing-batches/:id/cancel { reason? }                    (owner)
//   GET  /api/signing-batches/:id/certificates/:certificateId/signed   download link
//
// The jobs (generation, signed return) are driven through /api/jobs/:id/…
// like every chunked job; anyone logged in can continue them.

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Multer } from 'multer';
import { requireRole, type AuthUser } from '../auth';
import { idParam } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import type { JobEngine } from '../jobs/engine';
import type { ResourceLoader } from '../templates/resources';
import { startBatchGeneration } from './generateJob';
import {
  cancelBatchTx,
  createBatch,
  getBatch,
  listBatches,
  listCandidates,
  mergedDownload,
  removeSignedFiles,
  signedDownload,
} from './service';
import { startSignedReturn } from './signedJob';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;
const batchId = (req: Request) => idParam(req.params.id, 'lote não encontrado');

function originalName(file: Express.Multer.File): string {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return decoded.includes('�') ? file.originalname : decoded;
}

export interface BatchRouterDeps {
  db: Db;
  jobs: JobEngine;
  certificateFiles: FileStore;
  resources: ResourceLoader;
  chunkSize: number;
  upload: Multer;
}

export function batchesRouter(deps: BatchRouterDeps): Router {
  const { db, jobs, certificateFiles, resources, chunkSize, upload } = deps;
  const router = Router();

  const detail = async (id: string) => ({
    ...(await getBatch(db, id)),
    jobs: {
      generation: await jobs.latestForBatch(id, 'batch_generate'),
      signedReturn: await jobs.latestForBatch(id, 'signed_return'),
    },
  });

  router.get(
    '/signing-batches',
    wrap(async (req, res) => {
      res.json({ items: await listBatches(db, req.query as Record<string, unknown>) });
    })
  );

  router.get(
    '/signing-batches/candidates',
    wrap(async (req, res) => {
      res.json(await listCandidates(db, req.query as Record<string, unknown>));
    })
  );

  router.post(
    '/signing-batches',
    wrap(async (req, res) => {
      const user = userOf(req);
      const created = await createBatch(db, resources, user, req.body);
      // The batch exists from here on; if starting the job fails, the
      // detail page offers to start it again (POST …/pdf).
      let job = null;
      try {
        job = await startBatchGeneration(db, jobs, user, created.id, chunkSize);
      } catch (err) {
        console.error(`lote ${created.number}: o trabalho de geração não começou: ${(err as Error).message}`);
      }
      res.status(201).json({ batch: created, job });
    })
  );

  router.get(
    '/signing-batches/:id',
    wrap(async (req, res) => {
      res.json(await detail(batchId(req)));
    })
  );

  router.post(
    '/signing-batches/:id/pdf',
    wrap(async (req, res) => {
      res.json(await startBatchGeneration(db, jobs, userOf(req), batchId(req), chunkSize));
    })
  );

  router.get(
    '/signing-batches/:id/merged',
    wrap(async (req, res) => {
      res.json(await mergedDownload(db, certificateFiles, batchId(req)));
    })
  );

  router.post(
    '/signing-batches/:id/signed',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o PDF assinado no campo "file"');
      const job = await startSignedReturn(
        db,
        jobs,
        userOf(req),
        batchId(req),
        { bytes: req.file.buffer, fileName: originalName(req.file) },
        chunkSize
      );
      res.status(201).json(job);
    })
  );

  router.post(
    '/signing-batches/:id/cancel',
    requireRole('owner'),
    wrap(async (req, res) => {
      const id = batchId(req);
      const raw = (req.body ?? {}) as { reason?: unknown };
      const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim().slice(0, 500) : null;
      const released = await db.tx((tx) => cancelBatchTx(tx, userOf(req), id, reason));
      // Generation or signed return still running: stop them and drop what they uploaded.
      await jobs.stopBatchJobs(id, 'o lote foi cancelado');
      await removeSignedFiles(certificateFiles, id, released);
      res.json(await detail(id));
    })
  );

  router.get(
    '/signing-batches/:id/certificates/:certificateId/signed',
    wrap(async (req, res) => {
      const certificateId = idParam(req.params.certificateId, 'certificado não encontrado');
      res.json(await signedDownload(db, certificateFiles, batchId(req), certificateId));
    })
  );

  return router;
}
