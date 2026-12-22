// dashboards/routes.ts
// Analysis (M11: C9, C10, C11). Mounted after requireAuth: admin and owner
// see everything here (design §10).
//
//   GET /api/dashboards/courses?from&to&course&edition&source&program&area&level&modality
//   GET /api/dashboards/students?<same filters>
//   GET /api/home                         pending items of the start screen
//   GET /api/editions/:id/report          edition report (PDF)

import { Router, type NextFunction, type Request, type Response } from 'express';
import { audit } from '../audit';
import type { AuthUser } from '../auth';
import { idParam } from '../catalog/input';
import type { Db } from '../db';
import { coursesDashboard, studentsDashboard } from './dashboards';
import { editionReport } from './editionReport';
import { dashboardFilters } from './filters';
import { homeView } from './home';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;

export function dashboardsRouter(db: Db, options: { staleBatchDays: number }): Router {
  const router = Router();

  router.get(
    '/dashboards/courses',
    wrap(async (req, res) => {
      res.json(await coursesDashboard(db, dashboardFilters(req.query as Record<string, unknown>)));
    })
  );
  router.get(
    '/dashboards/students',
    wrap(async (req, res) => {
      res.json(await studentsDashboard(db, dashboardFilters(req.query as Record<string, unknown>)));
    })
  );

  router.get(
    '/home',
    wrap(async (_req, res) => {
      res.json(await homeView(db, { staleBatchDays: options.staleBatchDays }));
    })
  );

  router.get(
    '/editions/:id/report',
    wrap(async (req, res) => {
      const id = idParam(req.params.id, 'edição não encontrada');
      const user = userOf(req);
      const report = await editionReport(db, id, { generatedBy: user.name || user.email || 'usuário' });
      await audit(db, user, 'edition.report', 'edition', id, { rows: report.rows });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${report.fileName}"; filename*=UTF-8''${encodeURIComponent(report.fileName)}`
      );
      res.setHeader('Content-Length', String(report.bytes.length));
      res.end(Buffer.from(report.bytes));
    })
  );

  return router;
}
