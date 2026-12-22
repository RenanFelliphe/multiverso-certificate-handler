// certificates/routes.ts
// Consultation and actions on certificates (M8: B8, C7). Mounted after
// requireAuth; the rules that depend on the status (signed → owner) live
// in the service.
//
//   GET   /api/certificates?q&course&edition&student&status&batch&import&from&to&order&page&pageSize
//   GET   /api/certificates/:id            detail + history
//   PATCH /api/certificates/:id            { hoursOverride?, completionDate? }  (pending only)
//   POST  /api/certificates/:id/cancel     { reason }   pending: admin/owner · signed: owner
//   POST  /api/certificates/:id/reissue    { reason }   → the new certificate (201)
//   GET   /api/certificates/:id/download   link to the signed PDF
//
//   GET   /api/search?q=                    global search

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { AuthUser } from '../auth';
import { idParam } from '../catalog/input';
import type { Db } from '../db';
import type { FileStore } from '../fileStore';
import { search } from '../search';
import {
  cancelCertificate,
  certificateDownload,
  getCertificate,
  listCertificates,
  reissueCertificate,
  updateCertificate,
} from './service';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;
const certificateId = (req: Request) => idParam(req.params.id, 'certificado não encontrado');

export function certificatesRouter(db: Db, certificateFiles: FileStore): Router {
  const router = Router();

  router.get(
    '/search',
    wrap(async (req, res) => {
      res.json(await search(db, req.query.q));
    })
  );

  router.get(
    '/certificates',
    wrap(async (req, res) => {
      res.json(await listCertificates(db, req.query as Record<string, unknown>));
    })
  );
  router.get(
    '/certificates/:id',
    wrap(async (req, res) => {
      res.json(await getCertificate(db, certificateId(req)));
    })
  );
  router.patch(
    '/certificates/:id',
    wrap(async (req, res) => {
      res.json(await updateCertificate(db, userOf(req), certificateId(req), req.body));
    })
  );
  router.post(
    '/certificates/:id/cancel',
    wrap(async (req, res) => {
      res.json(await cancelCertificate(db, userOf(req), certificateId(req), req.body));
    })
  );
  router.post(
    '/certificates/:id/reissue',
    wrap(async (req, res) => {
      res.status(201).json(await reissueCertificate(db, userOf(req), certificateId(req), req.body));
    })
  );
  router.get(
    '/certificates/:id/download',
    wrap(async (req, res) => {
      res.json(await certificateDownload(db, certificateFiles, certificateId(req)));
    })
  );

  return router;
}
