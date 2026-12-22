// catalog/routes.ts
// Registration routes (M4): managed lists, courses, editions and students.
// Mounted after requireAuth: every route needs a complete login; the
// owner-only ones also go through requireRole('owner').
//
//   GET   /api/lists                         the three lists (everyone)
//   POST  /api/lists/:kind                   new item        (owner)
//   PATCH /api/lists/:kind/:id               rename / (de)activate (owner)
//
//   GET   /api/courses?q&source&program&area&level&modality&tag&status
//   POST  /api/courses
//   GET   /api/courses/:id
//   PATCH /api/courses/:id                   defaultHours: owner only
//   GET   /api/courses/:id/editions
//   POST  /api/courses/:id/editions
//
//   GET   /api/editions/:id
//   PATCH /api/editions/:id
//   POST  /api/editions/:id/close | /reopen
//
//   GET   /api/students?q&course&edition&page&pageSize
//   GET   /api/students/:id
//   PATCH /api/students/:id
//   GET   /api/students/:id/timeline
//   GET   /api/students/:id/merge-preview?other=   (owner)
//   POST  /api/students/:id/merge { studentId }    (owner) — :id stays, studentId is removed
//
// Reversible deletion (owner, M8 — docs/arquitetura/design.md §2):
//   DELETE /api/{courses|editions|students}/:id
//   POST   /api/{courses|editions|students}/:id/restore
//   GET    /api/deleted?kind&q&by&from&to&page     deleted items (catalog/deletedItems.ts)
//
// GET /api/courses/:id and /api/courses/:id/editions carry the indicators
// of the course page (C4).

import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireRole, type AuthUser } from '../auth';
import type { Db } from '../db';
import { courseFilters, createCourse, getCourse, listCourses, updateCourse } from './courses';
import { deleteItem, restoreItem, type DeletableKind } from './deletion';
import { listDeleted } from './deletedItems';
import { createEdition, getEdition, listEditions, setEditionStatus, updateEdition } from './editions';
import { courseIndicators, editionIndicators } from './indicators';
import { mergePreview, mergeStudents } from './merge';
import { studentTimeline } from './timeline';
import { idParam } from './input';
import { allLists, createItem, listKind, updateItem } from './lists';
import { getStudent, listStudents, updateStudent } from './students';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;
const courseId = (req: Request) => idParam(req.params.id, 'curso não encontrado');
const editionId = (req: Request) => idParam(req.params.id, 'edição não encontrada');
const studentId = (req: Request) => idParam(req.params.id, 'aluno não encontrado');

export function catalogRouter(db: Db): Router {
  const router = Router();
  const owner = requireRole('owner');

  // Lists -------------------------------------------------------------
  router.get(
    '/lists',
    wrap(async (_req, res) => {
      res.json(await allLists(db));
    })
  );
  router.post(
    '/lists/:kind',
    owner,
    wrap(async (req, res) => {
      res.status(201).json(await createItem(db, userOf(req), listKind(req.params.kind), req.body));
    })
  );
  router.patch(
    '/lists/:kind/:id',
    owner,
    wrap(async (req, res) => {
      const kind = listKind(req.params.kind);
      const id = idParam(req.params.id, 'item não encontrado');
      res.json(await updateItem(db, userOf(req), kind, id, req.body));
    })
  );

  // Courses -----------------------------------------------------------
  router.get(
    '/courses',
    wrap(async (req, res) => {
      res.json({ items: await listCourses(db, courseFilters(req.query as Record<string, unknown>)) });
    })
  );
  router.post(
    '/courses',
    wrap(async (req, res) => {
      res.status(201).json(await createCourse(db, userOf(req), req.body));
    })
  );
  router.get(
    '/courses/:id',
    wrap(async (req, res) => {
      const id = courseId(req);
      res.json({ ...(await getCourse(db, id)), indicators: await courseIndicators(db, id) });
    })
  );
  router.patch(
    '/courses/:id',
    wrap(async (req, res) => {
      res.json(await updateCourse(db, userOf(req), courseId(req), req.body));
    })
  );
  router.get(
    '/courses/:id/editions',
    wrap(async (req, res) => {
      const id = courseId(req);
      await getCourse(db, id); // 404 for a missing/deleted course
      const indicators = await editionIndicators(db, id);
      res.json({ items: (await listEditions(db, id)).map((e) => ({ ...e, indicators: indicators[e.id] ?? null })) });
    })
  );
  router.post(
    '/courses/:id/editions',
    wrap(async (req, res) => {
      res.status(201).json(await createEdition(db, userOf(req), courseId(req), req.body));
    })
  );

  // Editions ----------------------------------------------------------
  router.get(
    '/editions/:id',
    wrap(async (req, res) => {
      res.json(await getEdition(db, editionId(req)));
    })
  );
  router.patch(
    '/editions/:id',
    wrap(async (req, res) => {
      res.json(await updateEdition(db, userOf(req), editionId(req), req.body));
    })
  );
  router.post(
    '/editions/:id/close',
    wrap(async (req, res) => {
      res.json(await setEditionStatus(db, userOf(req), editionId(req), 'closed'));
    })
  );
  router.post(
    '/editions/:id/reopen',
    wrap(async (req, res) => {
      res.json(await setEditionStatus(db, userOf(req), editionId(req), 'open'));
    })
  );

  // Students ----------------------------------------------------------
  router.get(
    '/students',
    wrap(async (req, res) => {
      res.json(await listStudents(db, req.query as Record<string, unknown>));
    })
  );
  router.get(
    '/students/:id',
    wrap(async (req, res) => {
      res.json(await getStudent(db, studentId(req)));
    })
  );
  router.patch(
    '/students/:id',
    wrap(async (req, res) => {
      res.json(await updateStudent(db, userOf(req), studentId(req), req.body));
    })
  );
  router.get(
    '/students/:id/timeline',
    wrap(async (req, res) => {
      res.json({ items: await studentTimeline(db, studentId(req)) });
    })
  );
  router.get(
    '/students/:id/merge-preview',
    owner,
    wrap(async (req, res) => {
      const other = idParam(req.query.other, 'o aluno a mesclar não foi encontrado');
      res.json(await mergePreview(db, studentId(req), other));
    })
  );
  router.post(
    '/students/:id/merge',
    owner,
    wrap(async (req, res) => {
      res.json(await mergeStudents(db, userOf(req), studentId(req), req.body));
    })
  );

  // Reversible deletion (owner) ----------------------------------------
  const deletable: [string, DeletableKind, (req: Request) => string][] = [
    ['courses', 'course', courseId],
    ['editions', 'edition', editionId],
    ['students', 'student', studentId],
  ];
  for (const [path, kind, readId] of deletable) {
    router.delete(
      `/${path}/:id`,
      owner,
      wrap(async (req, res) => {
        res.json(await deleteItem(db, userOf(req), kind, readId(req)));
      })
    );
    router.post(
      `/${path}/:id/restore`,
      owner,
      wrap(async (req, res) => {
        res.json(await restoreItem(db, userOf(req), kind, readId(req)));
      })
    );
  }
  router.get(
    '/deleted',
    owner,
    wrap(async (req, res) => {
      res.json(await listDeleted(db, req.query as Record<string, unknown>));
    })
  );

  return router;
}
