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

import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireRole, type AuthUser } from '../auth';
import type { Db } from '../db';
import { courseFilters, createCourse, getCourse, listCourses, updateCourse } from './courses';
import { createEdition, getEdition, listEditions, setEditionStatus, updateEdition } from './editions';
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
      res.json(await getCourse(db, courseId(req)));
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
      res.json({ items: await listEditions(db, id) });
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

  return router;
}
