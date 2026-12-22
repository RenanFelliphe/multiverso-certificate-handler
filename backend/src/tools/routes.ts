// tools/routes.ts
// Tool history, presets, the database name recognition for the split
// preview, and the list exports (M10: F4, F5, F7, C8). Mounted after
// requireAuth: admin and owner use all of it; editing someone else's
// preset is owner-only (checked in presets.ts).
//
//   GET    /api/tool-runs?tool&user&from&to&page&pageSize   history
//   GET    /api/tool-runs/:id                              detail (settings to repeat)
//   GET    /api/tool-runs/:id/download                     link to the result (7 days)
//
//   GET    /api/tool-presets?tool=split
//   POST   /api/tool-presets          { tool, name, config }
//   PATCH  /api/tool-presets/:id      { name?, config? }   owner or creator
//   DELETE /api/tool-presets/:id                           owner or creator
//
//   POST   /api/tools/recognize       { texts: string[] } → { pages: [{ name, course } | null], notes }
//
//   GET    /api/exports/{certificates|students|courses|editions}?format=csv|xlsx&<filters of the list>

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { recognizeNameCourse } from '../certificateReader';
import { exportList } from '../exports/exports';
import { getToolRun, listToolRuns, toolRunDownload } from './history';
import { createPreset, deletePreset, listPresets, updatePreset } from './presets';
import { dbRecognizer } from './recognizer';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;

/** Most pages the preview recognition reads in one request. */
const MAX_RECOGNIZE_PAGES = 5000;

export function toolsRouter(db: Db, toolFiles: FileStore): Router {
  const router = Router();

  // History ------------------------------------------------------------
  router.get(
    '/tool-runs',
    wrap(async (req, res) => {
      res.json(await listToolRuns(db, req.query as Record<string, unknown>));
    })
  );
  router.get(
    '/tool-runs/:id',
    wrap(async (req, res) => {
      res.json(await getToolRun(db, String(req.params.id)));
    })
  );
  router.get(
    '/tool-runs/:id/download',
    wrap(async (req, res) => {
      res.json(await toolRunDownload(db, toolFiles, String(req.params.id)));
    })
  );

  // Presets ------------------------------------------------------------
  router.get(
    '/tool-presets',
    wrap(async (req, res) => {
      res.json(await listPresets(db, userOf(req), req.query as Record<string, unknown>));
    })
  );
  router.post(
    '/tool-presets',
    wrap(async (req, res) => {
      res.status(201).json(await createPreset(db, userOf(req), req.body));
    })
  );
  router.patch(
    '/tool-presets/:id',
    wrap(async (req, res) => {
      res.json(await updatePreset(db, userOf(req), String(req.params.id), req.body));
    })
  );
  router.delete(
    '/tool-presets/:id',
    wrap(async (req, res) => {
      res.json(await deletePreset(db, userOf(req), String(req.params.id)));
    })
  );

  // Name recognition for the split preview (the API does the same when splitting).
  router.post(
    '/tools/recognize',
    wrap(async (req, res) => {
      const texts = req.body?.texts;
      if (!Array.isArray(texts) || texts.some((t) => typeof t !== 'string')) {
        throw new UserError('envie "texts": o texto de cada página', 422, 'invalid_field');
      }
      if (texts.length > MAX_RECOGNIZE_PAGES) throw new UserError(`no máximo ${MAX_RECOGNIZE_PAGES} páginas`, 422, 'too_many');
      const byDb = await dbRecognizer(db);
      const notes: string[] = [];
      const pages = (texts as string[]).map((text, i) => {
        const found = byDb(text);
        if (found.recognized) return { ...found.recognized, source: 'database' as const };
        const byTemplate = recognizeNameCourse(text);
        if (found.note && !byTemplate) notes.push(`página ${i + 1}: ${found.note}`);
        return byTemplate ? { ...byTemplate, source: 'template' as const } : null;
      });
      res.json({ pages, notes });
    })
  );

  // Exports ------------------------------------------------------------
  router.get(
    '/exports/:kind',
    wrap(async (req, res) => {
      const kind = String(req.params.kind);
      const file = await exportList(db, kind, req.query as Record<string, unknown>);
      await audit(db, userOf(req), 'export.download', 'export', null, {
        kind,
        format: file.fileName.endsWith('.xlsx') ? 'xlsx' : 'csv',
        rows: file.rows,
        filters: Object.fromEntries(Object.entries(req.query).filter(([k]) => k !== 'format')),
      });
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
      res.setHeader('Content-Length', String(file.bytes.length));
      res.end(Buffer.from(file.bytes));
    })
  );

  return router;
}
