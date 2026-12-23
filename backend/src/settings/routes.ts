// settings/routes.ts
// Configurações (owner, M12 — plan B9). Mounted after requireAuth; every
// route also goes through requireRole('owner') (with 2FA on, after the second step).
//
//   GET   /api/users                          users, with level, status, 2FA and last access
//   POST  /api/users { name, email, role? }   invite (Supabase sends the e-mail)
//   PATCH /api/users/:id { role?, active? }   change level / deactivate / reactivate
//
//   GET   /api/audit-log?actor&action&entity&entityId&from&to&q&page&pageSize
//   GET   /api/audit-log/facets               options of the filters
//   GET   /api/audit-log/export?format=csv|xlsx&<the same filters>
//
// The deleted items are in catalog/routes.ts (GET /api/deleted).

import { Router, type NextFunction, type Request, type Response } from 'express';
import { audit } from '../audit';
import { requireRole, type AuthUser } from '../auth';
import { idParam, queryText } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import { toCsv, toXlsx, type Table } from '../exports/exports';
import { auditEntriesForExport, auditFacets, listAuditLog, TIME_ZONE } from './auditLog';
import { inviteUser, listUsers, updateUser, type UserDirectory } from './users';

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;

export interface SettingsDeps {
  db: Db;
  directory: UserDirectory;
  /**
   * Address of the web interface (APP_URL), where the invite link lands.
   * Without it, the origin of the owner's browser is used.
   */
  appUrl: string | null;
}

/** Where the invite link sends the new user: the page where they choose a password. */
function inviteRedirect(req: Request, appUrl: string | null): string | null {
  const base = appUrl ?? (typeof req.headers.origin === 'string' ? req.headers.origin : null);
  if (!base || !/^https?:\/\/[^\s/]+$/i.test(base.replace(/\/+$/, ''))) return null;
  return `${base.replace(/\/+$/, '')}/recuperar-senha`;
}

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: TIME_ZONE });

export function settingsRouter({ db, directory, appUrl }: SettingsDeps): Router {
  const router = Router();
  const owner = requireRole('owner');

  // Users -------------------------------------------------------------
  router.get(
    '/users',
    owner,
    wrap(async (req, res) => {
      res.json({ items: await listUsers(db, userOf(req)) });
    })
  );
  router.post(
    '/users',
    owner,
    wrap(async (req, res) => {
      res.status(201).json(await inviteUser(db, directory, userOf(req), req.body, inviteRedirect(req, appUrl)));
    })
  );
  router.patch(
    '/users/:id',
    owner,
    wrap(async (req, res) => {
      const id = idParam(req.params.id, 'usuário não encontrado');
      res.json(await updateUser(db, directory, userOf(req), id, req.body));
    })
  );

  // Audit log ---------------------------------------------------------
  router.get(
    '/audit-log',
    owner,
    wrap(async (req, res) => {
      res.json(await listAuditLog(db, req.query as Record<string, unknown>));
    })
  );
  router.get(
    '/audit-log/facets',
    owner,
    wrap(async (_req, res) => {
      res.json(await auditFacets(db));
    })
  );
  router.get(
    '/audit-log/export',
    owner,
    wrap(async (req, res) => {
      const query = req.query as Record<string, unknown>;
      const format = queryText(query, 'format') || 'csv';
      if (format !== 'csv' && format !== 'xlsx') throw new UserError('formato inválido (use csv ou xlsx)', 422, 'invalid_field');
      const entries = await auditEntriesForExport(db, query);
      const table: Table = {
        title: 'Registro de ações',
        fileBase: 'registro-de-acoes',
        headers: ['Data e hora', 'Quem', 'Ação', 'Código da ação', 'Item', 'Tipo do item', 'Id do item', 'Detalhes'],
        widths: [20, 26, 30, 26, 34, 18, 38, 60],
        rows: entries.map((e) => [
          dateTime.format(new Date(e.createdAt)),
          e.actor?.name ?? 'Sistema',
          e.label,
          e.action,
          e.entityName,
          e.entityLabel,
          e.entityId,
          Object.keys(e.details).length ? JSON.stringify(e.details) : null,
        ]),
      };
      const filters = Object.fromEntries(Object.entries(query).filter(([k]) => k !== 'format'));
      await audit(db, userOf(req), 'audit_log.export', 'audit_log', null, { format, rows: entries.length, filters });
      const stamp = new Date().toISOString().slice(0, 10);
      const bytes = format === 'csv' ? toCsv(table) : await toXlsx(table);
      res.setHeader(
        'Content-Type',
        format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${table.fileBase}-${stamp}.${format}"`);
      res.setHeader('Content-Length', String(bytes.length));
      res.end(Buffer.from(bytes));
    })
  );

  return router;
}
