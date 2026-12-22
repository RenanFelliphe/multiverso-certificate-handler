// imports/routes.ts
// Persisted import (M5). Both routes take the spreadsheet again (multipart
// `file`, CSV or .xlsx) plus `options` (JSON, see analyze.ts): the file is
// small, and re-reading it is what keeps the confirmation honest.
//
//   POST /api/imports/analyze   what would happen, row by row (writes nothing)
//   POST /api/imports           confirm → certificates pending

import { Router, type NextFunction, type Request, type Response } from 'express';
import type multer from 'multer';
import type { AuthUser } from '../auth';
import type { Db } from '../db';
import { UserError } from '../errors';
import { analyzeImport, parseOptions } from './analyze';
import { commitImport } from './commit';
import type { ResourceLoader } from '../templates/resources';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

/** multer decodes multipart file names as latin1; browsers send UTF-8. */
function originalName(file: Express.Multer.File): string {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return decoded.includes('�') ? file.originalname : decoded;
}

function readRequest(req: Request) {
  if (!req.file) throw new UserError('envie a planilha (CSV ou .xlsx) no campo "file"');
  let options: unknown = {};
  if (typeof req.body?.options === 'string' && req.body.options.trim() !== '') {
    try {
      options = JSON.parse(req.body.options);
    } catch {
      throw new UserError('o campo "options" não é um JSON válido');
    }
  }
  return { file: { buffer: req.file.buffer, fileName: originalName(req.file) }, options: parseOptions(options) };
}

/** `resources`: fonts and images of the templates, to check each row's certificate (T10). */
export function importsRouter(db: Db, upload: multer.Multer, resources?: ResourceLoader): Router {
  const router = Router();

  router.post(
    '/imports/analyze',
    upload.single('file'),
    wrap(async (req, res) => {
      const { file, options } = readRequest(req);
      res.json(await analyzeImport(db, file, options, resources));
    })
  );

  router.post(
    '/imports',
    upload.single('file'),
    wrap(async (req, res) => {
      const { file, options } = readRequest(req);
      res.status(201).json(await commitImport(db, req.user as AuthUser, file, options, resources));
    })
  );

  return router;
}
