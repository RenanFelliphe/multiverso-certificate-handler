// templates/routes.ts
// Template API (docs/templates/plano-implementacao.md, T4). Mounted after
// requireAuth: admin and owner can do everything (design §13).
//
//   GET   /api/templates?archived=1             list
//   POST  /api/templates                        { name, description?, document?, courseId? }
//   GET   /api/templates/:id                    detail with the draft
//   PATCH /api/templates/:id                    { name?, description?, document?, revision, force? } (409 draft_conflict)
//   POST  /api/templates/:id/check              publish checks, without publishing
//   POST  /api/templates/:id/publish            { notes?, revision? } → new version (422 publish_blocked)
//   GET   /api/templates/:id/versions
//   GET   /api/templates/:id/versions/:versionId
//   POST  /api/templates/:id/restore/:versionId copies the version into the draft
//   POST  /api/templates/:id/duplicate          { name?, versionId?, courseId? }
//   POST  /api/templates/:id/archive | /unarchive
//   DELETE /api/templates/:id                    deletes for good (draft and versions); courses/editions lose the link
//   POST  /api/templates/preview                { document? | templateId (+versionId?), certificateId?, values?, row? } → PDF
//
//   PUT   /api/courses/:id/template             { templateId | null }
//   PUT   /api/editions/:id/template            { templateId | null }
//
//   GET   /api/template-assets                  uploaded images and backgrounds
//   POST  /api/template-assets                  multipart `file` (PNG, JPG, WEBP, AVIF, SVG or PDF)
//   GET   /api/template-assets/:id              one asset
//   GET   /api/template-assets/:id/file         the file itself (the editor draws it)
//   GET   /api/template-assets/:id/thumbnail    small WEBP copy of an image (lists, logo library)
//   GET   /api/template-assets/:id/url          signed link
//
//   GET    /api/logo-groups                     logo library: groups with their logos
//   POST   /api/logo-groups                     { name }
//   PATCH  /api/logo-groups/:id                 { name }
//   DELETE /api/logo-groups/:id                 removes the group and its logos (images stay)
//   PUT    /api/logo-groups/:id/order           { logoIds }: every logo of the group, in the new order
//   POST   /api/logos                           { groupId, name, assetId }
//   PATCH  /api/logos/:id                       { name?, groupId?, assetId? }
//   DELETE /api/logos/:id                       removes the logo (the image stays)
//
//   GET   /api/fonts?all=1                    families (all=1: inactive too)
//   POST  /api/fonts                            multipart `family` + `regular`, `bold`, `italic`, `boldItalic`
//   PATCH /api/fonts/:id                        { active }
//   GET   /api/fonts/:id/files                  signed links of each variant
//   GET   /api/fonts/:id/files/:variant         the font file (the editor measures and shows with it)
//   GET   /api/fonts/google?q=&category=&offset=  search the Google Fonts catalog (enabled: false without the key)
//   GET   /api/fonts/google/preview?family=     the family name in its own font (small TTF)
//   POST  /api/fonts/google                     { family } → imports it (its four variants, when it has them)

import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Multer } from 'multer';
import { exampleSystemValues, type FontVariant, type TemplateDocument } from '@certificados/template-engine';
import type { AuthUser } from '../auth';
import { idParam, isUuid } from '../catalog/input';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { createLogo, createLogoGroup, deleteLogo, deleteLogoGroup, listLogoGroups, renameLogoGroup, reorderLogos, updateLogo } from './logos';
import { prepareCertificate, renderPdf } from './render';
import { dbResources } from './resources';
import {
  checkTemplate,
  createTemplate,
  documentFrom,
  duplicateTemplate,
  getTemplate,
  getVersion,
  listTemplates,
  listVersions,
  PublishBlocked,
  publishTemplate,
  restoreVersion,
  setArchived,
  deleteTemplate,
  setCourseTemplate,
  setEditionTemplate,
  updateTemplate,
} from './service';
import { certificateData } from './systemValues';
import { GOOGLE_CATEGORIES, type GoogleFonts } from './googleFonts';
import {
  assetFile,
  assetThumbnail,
  assetUrl,
  fontFile,
  fontFiles,
  getAsset,
  importGoogleFont,
  listAssets,
  listFonts,
  registeredFamilies,
  setFontActive,
  uploadAsset,
  uploadFont,
} from './uploads';

/** Sends file bytes; assets and font files never change under the same id/path. */
function sendFile(res: Response, file: { bytes: Uint8Array; mime: string }, cache = 'private, max-age=3600'): void {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Cache-Control', cache);
  res.end(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength));
}

type AsyncHandler = (req: Request, res: Response) => Promise<void>;
const wrap =
  (handler: AsyncHandler) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

const userOf = (req: Request): AuthUser => req.user!;
const templateId = (req: Request) => idParam(req.params.id, 'template não encontrado');

function fileName(file: Express.Multer.File): string {
  const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return decoded.includes('�') ? file.originalname : decoded;
}

const stringRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]));
};

export function templatesRouter(db: Db, store: FileStore, upload: Multer, google: GoogleFonts | null = null): Router {
  const router = Router();
  const resources = dbResources(db, store);

  // Templates ---------------------------------------------------------
  router.get(
    '/templates',
    wrap(async (req, res) => {
      res.json({ items: await listTemplates(db, req.query as Record<string, unknown>) });
    })
  );
  router.post(
    '/templates',
    wrap(async (req, res) => {
      res.status(201).json(await createTemplate(db, userOf(req), req.body));
    })
  );

  // Preview: the draft being edited (document), a template's published
  // version, or a given version; with a real certificate or example data.
  // Problems (text that doesn't fit, empty variable) don't block the
  // preview: they come in the X-Certificate-Problems header (JSON, URI-encoded).
  router.post(
    '/templates/preview',
    wrap(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      let doc: TemplateDocument;
      if (body.document !== undefined) {
        doc = documentFrom(body.document);
      } else if (isUuid(body.templateId)) {
        if (body.versionId !== undefined) {
          if (!isUuid(body.versionId)) throw new UserError('versão não encontrada', 404, 'not_found');
          doc = (await getVersion(db, body.templateId, body.versionId)).document;
        } else {
          const template = await getTemplate(db, body.templateId);
          doc = template.currentVersion ? (await getVersion(db, template.id, template.currentVersion.id)).document : template.draft;
        }
      } else {
        throw new UserError('envie o documento ou o id do template', 422, 'invalid_field');
      }

      let data: { system: Record<string, string | null>; row: Record<string, unknown> };
      if (body.certificateId !== undefined) {
        if (!isUuid(body.certificateId)) throw new UserError('certificado não encontrado', 404, 'not_found');
        data = await certificateData(db, body.certificateId, { preview: true });
      } else {
        data = { system: { ...exampleSystemValues(), ...stringRecord(body.values) }, row: stringRecord(body.row) };
      }

      const loaded = await resources.load(doc);
      const prepared = prepareCertificate(doc, loaded, data);
      const bytes = await renderPdf([prepared], loaded);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="previa.pdf"');
      res.setHeader('X-Certificate-Problems', encodeURIComponent(JSON.stringify(prepared.problems)));
      res.setHeader('Access-Control-Expose-Headers', 'X-Certificate-Problems');
      res.end(Buffer.from(bytes));
    })
  );

  router.get(
    '/templates/:id',
    wrap(async (req, res) => {
      res.json(await getTemplate(db, templateId(req)));
    })
  );
  router.patch(
    '/templates/:id',
    wrap(async (req, res) => {
      res.json(await updateTemplate(db, userOf(req), templateId(req), req.body));
    })
  );
  router.post(
    '/templates/:id/check',
    wrap(async (req, res) => {
      res.json(await checkTemplate(db, resources, templateId(req)));
    })
  );
  router.post(
    '/templates/:id/publish',
    wrap(async (req, res) => {
      try {
        res.status(201).json(await publishTemplate(db, resources, userOf(req), templateId(req), req.body));
      } catch (err) {
        if (!(err instanceof PublishBlocked)) throw err;
        res.status(422).json({ error: err.message, code: err.code, problems: err.problems });
      }
    })
  );
  router.get(
    '/templates/:id/versions',
    wrap(async (req, res) => {
      res.json({ items: await listVersions(db, templateId(req)) });
    })
  );
  router.get(
    '/templates/:id/versions/:versionId',
    wrap(async (req, res) => {
      res.json(await getVersion(db, templateId(req), idParam(req.params.versionId, 'versão não encontrada')));
    })
  );
  router.post(
    '/templates/:id/restore/:versionId',
    wrap(async (req, res) => {
      res.json(await restoreVersion(db, userOf(req), templateId(req), idParam(req.params.versionId, 'versão não encontrada')));
    })
  );
  router.post(
    '/templates/:id/duplicate',
    wrap(async (req, res) => {
      res.status(201).json(await duplicateTemplate(db, userOf(req), templateId(req), req.body));
    })
  );
  router.post(
    '/templates/:id/archive',
    wrap(async (req, res) => {
      res.json(await setArchived(db, userOf(req), templateId(req), true));
    })
  );
  router.post(
    '/templates/:id/unarchive',
    wrap(async (req, res) => {
      res.json(await setArchived(db, userOf(req), templateId(req), false));
    })
  );
  router.delete(
    '/templates/:id',
    wrap(async (req, res) => {
      await deleteTemplate(db, userOf(req), templateId(req));
      res.status(204).end();
    })
  );

  // Links -------------------------------------------------------------
  router.put(
    '/courses/:id/template',
    wrap(async (req, res) => {
      res.json(await setCourseTemplate(db, userOf(req), idParam(req.params.id, 'curso não encontrado'), req.body));
    })
  );
  router.put(
    '/editions/:id/template',
    wrap(async (req, res) => {
      res.json(await setEditionTemplate(db, userOf(req), idParam(req.params.id, 'edição não encontrada'), req.body));
    })
  );

  // Assets ------------------------------------------------------------
  router.get(
    '/template-assets',
    wrap(async (_req, res) => {
      res.json({ items: await listAssets(db) });
    })
  );
  router.post(
    '/template-assets',
    upload.single('file'),
    wrap(async (req, res) => {
      if (!req.file) throw new UserError('envie o arquivo no campo "file"');
      const { asset, created } = await uploadAsset(db, store, userOf(req), { name: fileName(req.file), bytes: req.file.buffer });
      res.status(created ? 201 : 200).json(asset);
    })
  );
  router.get(
    '/template-assets/:id',
    wrap(async (req, res) => {
      const { storagePath: _path, ...asset } = await getAsset(db, idParam(req.params.id, 'imagem não encontrada'));
      res.json(asset);
    })
  );
  router.get(
    '/template-assets/:id/file',
    wrap(async (req, res) => {
      sendFile(res, await assetFile(db, store, idParam(req.params.id, 'imagem não encontrada')));
    })
  );
  router.get(
    '/template-assets/:id/thumbnail',
    wrap(async (req, res) => {
      // an asset never changes (same id, same file): the browser can keep it
      sendFile(res, await assetThumbnail(db, store, idParam(req.params.id, 'imagem não encontrada')), 'private, max-age=604800, immutable');
    })
  );
  router.get(
    '/template-assets/:id/url',
    wrap(async (req, res) => {
      res.json(await assetUrl(db, store, idParam(req.params.id, 'imagem não encontrada')));
    })
  );

  // Logo library ------------------------------------------------------
  const groupId = (req: Request) => idParam(req.params.id, 'grupo de logos não encontrado');
  const logoId = (req: Request) => idParam(req.params.id, 'logo não encontrado');
  router.get(
    '/logo-groups',
    wrap(async (_req, res) => {
      res.json({ items: await listLogoGroups(db) });
    })
  );
  router.post(
    '/logo-groups',
    wrap(async (req, res) => {
      res.status(201).json(await createLogoGroup(db, userOf(req), req.body));
    })
  );
  router.patch(
    '/logo-groups/:id',
    wrap(async (req, res) => {
      res.json(await renameLogoGroup(db, userOf(req), groupId(req), req.body));
    })
  );
  router.delete(
    '/logo-groups/:id',
    wrap(async (req, res) => {
      await deleteLogoGroup(db, userOf(req), groupId(req));
      res.status(204).end();
    })
  );
  router.put(
    '/logo-groups/:id/order',
    wrap(async (req, res) => {
      res.json(await reorderLogos(db, userOf(req), groupId(req), req.body));
    })
  );
  router.post(
    '/logos',
    wrap(async (req, res) => {
      res.status(201).json(await createLogo(db, userOf(req), req.body));
    })
  );
  router.patch(
    '/logos/:id',
    wrap(async (req, res) => {
      res.json(await updateLogo(db, userOf(req), logoId(req), req.body));
    })
  );
  router.delete(
    '/logos/:id',
    wrap(async (req, res) => {
      await deleteLogo(db, userOf(req), logoId(req));
      res.status(204).end();
    })
  );

  // Fonts -------------------------------------------------------------
  router.get(
    '/fonts',
    wrap(async (req, res) => {
      res.json({ items: await listFonts(db, { includeInactive: req.query.all === '1' }) });
    })
  );
  router.post(
    '/fonts',
    upload.fields([
      { name: 'regular', maxCount: 1 },
      { name: 'bold', maxCount: 1 },
      { name: 'italic', maxCount: 1 },
      { name: 'boldItalic', maxCount: 1 },
    ]),
    wrap(async (req, res) => {
      const sent = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
      const files: Partial<Record<FontVariant, Uint8Array>> = {};
      for (const variant of ['regular', 'bold', 'italic', 'boldItalic'] as const) {
        const file = sent[variant]?.[0];
        if (file) files[variant] = file.buffer;
      }
      res.status(201).json(await uploadFont(db, store, userOf(req), req.body?.family, files));
    })
  );
  router.get(
    '/fonts/google',
    wrap(async (req, res) => {
      if (!google) {
        res.json({ enabled: false, total: 0, items: [] });
        return;
      }
      const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
      const category = (GOOGLE_CATEGORIES as readonly string[]).includes(String(req.query.category)) ? String(req.query.category) : undefined;
      const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
      const [found, registered] = await Promise.all([google.search({ q, category, offset, limit: 30 }), registeredFamilies(db)]);
      res.json({
        enabled: true,
        total: found.total,
        items: found.items.map((f) => ({ ...f, registered: registered.has(f.family.toLowerCase()) })),
      });
    })
  );
  router.get(
    '/fonts/google/preview',
    wrap(async (req, res) => {
      if (!google) throw new UserError('a busca no Google Fonts não está configurada', 503, 'not_configured');
      const bytes = await google.preview(String(req.query.family ?? ''));
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.type('font/ttf').send(Buffer.from(bytes));
    })
  );
  router.post(
    '/fonts/google',
    wrap(async (req, res) => {
      res.status(201).json(await importGoogleFont(db, store, userOf(req), google, req.body));
    })
  );
  router.patch(
    '/fonts/:id',
    wrap(async (req, res) => {
      res.json(await setFontActive(db, userOf(req), idParam(req.params.id, 'fonte não encontrada'), req.body));
    })
  );
  router.get(
    '/fonts/:id/files',
    wrap(async (req, res) => {
      res.json(await fontFiles(db, store, idParam(req.params.id, 'fonte não encontrada')));
    })
  );
  router.get(
    '/fonts/:id/files/:variant',
    wrap(async (req, res) => {
      sendFile(res, await fontFile(db, store, idParam(req.params.id, 'fonte não encontrada'), String(req.params.variant)));
    })
  );

  return router;
}
