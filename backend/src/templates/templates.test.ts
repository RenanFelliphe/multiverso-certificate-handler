// Templates (M6: T1 migration + T4 API) through the real API on the real
// schema (PGlite), with in-memory buckets.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { startTestApp, type TestApp } from '../testing/testApp';
import { DEFAULT_TEMPLATE_NAME } from './defaultTemplate';
import { BUILTIN_FONT_DIR } from './resources';
import { seedTemplates } from './seed';
import { effectiveTemplate } from './service';

const style = { fontFamily: 'Montserrat', fontSize: 14, color: '#333333' };

function doc(runs: unknown[], extra: Record<string, unknown> = {}, box: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    ...extra,
    pages: [
      {
        id: 'p1',
        elements: [{ id: 'texto', name: 'Texto', type: 'text', x: 100, y: 100, width: 500, height: 60, style, paragraphs: [{ runs }], ...box }],
      },
    ],
  };
}

const withName = doc([{ text: 'Certificamos que ' }, { variable: 'nome', style: { bold: true } }, { text: ' concluiu.' }]);

async function fixture(t: TestApp) {
  const [course] = await t.db.query<{ id: string }>(
    `insert into public.courses (name, name_key, default_hours) values ('Excel Básico', 'excel basico', 8) returning id`
  );
  const [edition] = await t.db.query<{ id: string }>(
    `insert into public.editions (course_id, name, starts_on, ends_on, modality, city, instructors)
     values ($1, 'Turma Nov/2026', '2026-11-01', '2026-11-30', 'live_online', 'Cataguases', 'Ana Lima') returning id`,
    [course.id]
  );
  const [student] = await t.db.query<{ id: string }>(
    `insert into public.students (name, name_key, email, city, state) values ($1, $2, 'claudia@exemplo.com', 'Leopoldina', 'MG') returning id`,
    [formatPersonName('cláudia cristina da silva'), nameKey('Cláudia Cristina da Silva')]
  );
  const [certificate] = await t.db.query<{ id: string }>(
    `insert into public.certificates (student_id, course_id, edition_id, completion_date, source_data)
     values ($1, $2, $3, '2026-11-30', '{"CPF": "123.456.789-00"}'::jsonb) returning id`,
    [student.id, course.id, edition.id]
  );
  return { courseId: course.id, editionId: edition.id, certificateId: certificate.id };
}

function form(fields: Record<string, string | { name: string; bytes: Uint8Array; type: string }>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') data.append(key, value);
    else data.append(key, new Blob([Buffer.from(value.bytes)], { type: value.type }), value.name);
  }
  return data;
}

/** 1×1 PNG. */
const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
);

describe('templates', () => {
  let t: TestApp;
  let admin: string;
  let ids: Awaited<ReturnType<typeof fixture>>;

  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    ids = await fixture(t);
  });
  after(() => t.close());

  // -------------------------------------------------------------------
  describe('migration (T1)', () => {
    it('versão é numerada em sequência e não muda depois de criada', async () => {
      const [tpl] = await t.db.query<{ id: string }>(
        `insert into public.templates (name, draft_document) values ('Teste banco', '{}'::jsonb) returning id`
      );
      const insert = () =>
        t.db.query<{ version_number: number; id: string }>(
          `insert into public.template_versions (template_id, version_number, document, page_size, page_count)
           values ($1, 99, '{}'::jsonb, 'A4_LANDSCAPE', 1) returning id, version_number`,
          [tpl.id]
        );
      const [v1] = await insert();
      const [v2] = await insert();
      assert.deepEqual([v1.version_number, v2.version_number], [1, 2]);
      await assert.rejects(t.db.query(`update public.template_versions set notes = 'x' where id = $1`, [v1.id]), /não pode ser alterada/);
      await assert.rejects(t.db.query(`delete from public.template_versions where id = $1`, [v1.id]), /não pode ser alterada/);
    });

    it('versão atual precisa ser do próprio template', async () => {
      const [a] = await t.db.query<{ id: string }>(`insert into public.templates (name, draft_document) values ('A', '{}') returning id`);
      const [b] = await t.db.query<{ id: string }>(`insert into public.templates (name, draft_document) values ('B', '{}') returning id`);
      const [va] = await t.db.query<{ id: string }>(
        `insert into public.template_versions (template_id, version_number, document, page_size, page_count)
         values ($1, 1, '{}', 'A4_LANDSCAPE', 1) returning id`,
        [a.id]
      );
      await assert.rejects(t.db.query('update public.templates set current_version_id = $2 where id = $1', [b.id, va.id]), /deste template/);
    });

    it('excluir template publicado: some de vez; cursos, edições e certificados ficam sem o vínculo', async () => {
      const created = await t.call('/api/templates', { method: 'POST', token: admin, json: { name: 'Para excluir' } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const id = created.body.id as string;
      await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { force: true, document: withName } });
      const published = await t.call(`/api/templates/${id}/publish`, { method: 'POST', token: admin, json: {} });
      assert.equal(published.status, 201, JSON.stringify(published.body));
      const versionId = published.body.version.id as string;

      // a course and an edition of their own use it; a certificate in signing was printed with it
      const [course] = await t.db.query<{ id: string }>(
        `insert into public.courses (name, name_key, default_hours, template_id) values ('Curso Excluir', 'curso excluir', 4, $1) returning id`,
        [id]
      );
      const [edition] = await t.db.query<{ id: string }>(
        `insert into public.editions (course_id, name, starts_on, ends_on, modality, city, instructors, template_id)
         values ($1, 'Turma X', '2026-11-01', '2026-11-30', 'live_online', 'Cataguases', 'Ana', $2) returning id`,
        [course.id, id]
      );
      const [student] = await t.db.query<{ id: string }>(
        `insert into public.students (name, name_key, email) values ('Bruno Excluir', 'bruno excluir', 'bruno@exemplo.com') returning id`
      );
      const [batch] = await t.db.query<{ id: string }>(`insert into public.signing_batches default values returning id`);
      const [certificate] = await t.db.query<{ id: string }>(
        `insert into public.certificates (student_id, course_id, edition_id, completion_date, source_data) values ($1, $2, $3, '2026-11-30', '{}') returning id`,
        [student.id, course.id, edition.id]
      );
      await t.db.query(
        `update public.certificates
            set status = 'in_signing', signing_batch_id = $2, batch_page = 1, printed_name = 'Bruno', printed_course = 'Curso Excluir',
                printed_hours = 4, printed_date = '30/11/2026', registration_number = 1, registration_year = 2026,
                template_version_id = $3, page_count = 1
          where id = $1`,
        [certificate.id, batch.id, versionId]
      );

      assert.equal((await t.call(`/api/templates/${id}`, { method: 'DELETE', token: admin })).status, 204);
      assert.equal((await t.call(`/api/templates/${id}`, { token: admin })).status, 404);
      assert.equal((await t.call(`/api/templates/${id}`, { method: 'DELETE', token: admin })).status, 404);
      assert.equal((await t.db.query('select 1 from public.template_versions where template_id = $1', [id])).length, 0);
      const [c] = await t.db.query<{ template_id: string | null }>('select template_id from public.courses where id = $1', [course.id]);
      const [e] = await t.db.query<{ template_id: string | null }>('select template_id from public.editions where id = $1', [edition.id]);
      const [cert] = await t.db.query<{ status: string; template_version_id: string | null; printed_name: string; page_count: number }>(
        'select status, template_version_id, printed_name, page_count from public.certificates where id = $1',
        [certificate.id]
      );
      assert.deepEqual([c.template_id, e.template_id], [null, null]);
      assert.deepEqual([cert.status, cert.template_version_id, cert.printed_name, cert.page_count], ['in_signing', null, 'Bruno', 1]);

      const [log] = await t.db.query<{ details: { name: string; courses: string[]; editions: number; certificates: number; versions: number } }>(
        `select details from public.audit_log where action = 'template.delete' and entity_id = $1`,
        [id]
      );
      assert.deepEqual(
        [log.details.name, log.details.courses, log.details.editions, log.details.certificates, log.details.versions],
        ['Para excluir', ['Curso Excluir'], 1, 1, 1]
      );
      // a version still can't be deleted on its own, nor swapped on a frozen certificate
      const other = await t.call('/api/templates', { method: 'POST', token: admin, json: { name: 'Fica' } });
      await t.call(`/api/templates/${other.body.id}`, { method: 'PATCH', token: admin, json: { force: true, document: withName } });
      const kept = await t.call(`/api/templates/${other.body.id}/publish`, { method: 'POST', token: admin, json: {} });
      await assert.rejects(t.db.query('delete from public.template_versions where id = $1', [kept.body.version.id]), /não pode ser alterada/);
      await assert.rejects(
        t.db.query('update public.certificates set template_version_id = $2 where id = $1', [certificate.id, kept.body.version.id]),
        /a versão do template não muda/
      );
      // leaves no course without a template behind (the seed links those)
      await t.db.query('update public.courses set template_id = $2 where id = $1', [course.id, other.body.id]);
    });

    it('certificado no lote exige o número de páginas', async () => {
      const [batch] = await t.db.query<{ id: string }>(`insert into public.signing_batches default values returning id`);
      await assert.rejects(
        t.db.query(
          `update public.certificates
              set status = 'in_signing', signing_batch_id = $2, batch_page = 1, printed_name = 'x', printed_course = 'y',
                  printed_hours = 8, printed_date = 'z', registration_number = 1, registration_year = 2026
            where id = $1`,
          [ids.certificateId, batch.id]
        ),
        /certificates_in_signing_complete/
      );
    });

    it('as 11 fontes fixas cadastradas, com os arquivos no repositório; variação ausente fica nula', async () => {
      const rows = await t.db.query<Record<string, string | null>>(
        `select family, source, regular_path, bold_path, italic_path, bold_italic_path from public.fonts order by lower(family)`
      );
      assert.deepEqual(
        rows.map((r) => r.family),
        ['Cinzel', 'EB Garamond', 'Great Vibes', 'Lato', 'Libre Baskerville', 'Merriweather', 'Montserrat', 'Open Sans', 'Playfair Display', 'Poppins', 'Raleway']
      );
      for (const row of rows) {
        assert.equal(row.source, 'builtin');
        for (const column of ['regular_path', 'bold_path', 'italic_path', 'bold_italic_path']) {
          const file = row[column];
          if (file) assert.ok(fs.existsSync(path.join(BUILTIN_FONT_DIR, path.basename(file))), `${row.family}: falta ${file}`);
        }
      }
      const by = new Map(rows.map((r) => [r.family, r]));
      assert.equal(by.get('Montserrat')!.bold_path, 'fonts/builtin/Montserrat-Bold.ttf');
      assert.equal(by.get('Montserrat')!.italic_path, 'fonts/builtin/Montserrat-Italic.ttf');
      assert.deepEqual([by.get('Cinzel')!.italic_path, by.get('Cinzel')!.bold_italic_path], [null, null]);
      assert.deepEqual([by.get('Great Vibes')!.bold_path, by.get('Great Vibes')!.italic_path], [null, null]);
    });
  });

  // -------------------------------------------------------------------
  describe('carga do template padrão', () => {
    it('envia fontes e fundo, publica a versão 1 e vincula os cursos sem template; rodar de novo não duplica', async () => {
      const first = await seedTemplates(t.db, t.templateStore);
      assert.deepEqual(first, { fontsUploaded: 39, templateCreated: true, coursesLinked: 1 });
      assert.ok(t.templateStore.files.has('fonts/builtin/Montserrat-Regular.ttf'));
      assert.deepEqual(await seedTemplates(t.db, t.templateStore), { fontsUploaded: 0, templateCreated: false, coursesLinked: 0 });

      const course = await t.call(`/api/courses/${ids.courseId}`, { token: admin });
      assert.equal(course.body.template.name, DEFAULT_TEMPLATE_NAME);
      assert.equal(course.body.template.published, true);

      const effective = await effectiveTemplate(t.db, ids.editionId);
      assert.ok(effective);
      assert.equal(effective.document.pages.length, 1);
    });

    it('prévia com um certificado real usa o template publicado do curso', async () => {
      const list = await t.call('/api/templates', { token: admin });
      const standard = list.body.items.find((x: { name: string }) => x.name === DEFAULT_TEMPLATE_NAME);
      assert.equal(standard.currentVersion.number, 1);
      assert.equal(standard.unpublishedChanges, false);

      const res = await fetch(`${t.url}/api/templates/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: standard.id, certificateId: ids.certificateId }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.deepEqual(JSON.parse(decodeURIComponent(res.headers.get('x-certificate-problems')!)), []);
      const pdf = await PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
      assert.equal(pdf.getPageCount(), 1);
    });
  });

  // -------------------------------------------------------------------
  describe('rascunho, publicação e versões (T4)', () => {
    let id: string;

    it('cria com documento em branco e valida o documento ao salvar', async () => {
      const created = await t.call('/api/templates', { method: 'POST', token: admin, json: { name: 'Certificado Parceiro' } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      id = created.body.id;
      assert.equal(created.body.draft.pages.length, 1);
      assert.equal(created.body.draftRevision, 1);
      assert.equal(created.body.currentVersion, null);

      const bad = await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { revision: 1, document: { schemaVersion: 1, pages: [] } } });
      assert.equal(bad.status, 422);
      assert.equal(bad.body.code, 'invalid_document');
    });

    it('salvar sobre uma revisão antiga dá conflito, a menos que escolha sobrescrever', async () => {
      const saved = await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { revision: 1, document: withName } });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal(saved.body.draftRevision, 2);
      assert.equal(saved.body.unpublishedChanges, true);

      const stale = await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { revision: 1, document: withName } });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.code, 'draft_conflict');

      const forced = await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { force: true, document: withName } });
      assert.equal(forced.body.draftRevision, 3);
    });

    it('publicar exige {nome}, variáveis existentes, sem ciclo, fontes com a variação usada', async () => {
      const blocked = doc(
        [{ variable: 'curso', style: { fontFamily: 'Cinzel', italic: true } }, { variable: 'a' }, { variable: 'sumida' }],
        {
          variables: [
            { name: 'a', source: { kind: 'composition', template: '{b}' } },
            { name: 'b', source: { kind: 'composition', template: '{a}' } },
          ],
        }
      );
      await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { force: true, document: blocked } });
      const res = await t.call(`/api/templates/${id}/publish`, { method: 'POST', token: admin, json: {} });
      assert.equal(res.status, 422);
      assert.equal(res.body.code, 'publish_blocked');
      const problems: string[] = res.body.problems;
      assert.ok(problems.some((p) => p.includes('{nome}')));
      assert.ok(problems.some((p) => p.includes('{sumida} não existe')));
      assert.ok(problems.some((p) => p.includes('circular')));
      assert.ok(problems.some((p) => p.includes('não tem a variação itálico')));
    });

    it('publica a versão 1 e avisa a caixa que estoura com nomes longos', async () => {
      const tight = doc([{ variable: 'nome' }, { text: ' — ' }, { variable: 'curso' }], {}, { height: 20, width: 650 });
      const current = await t.call(`/api/templates/${id}`, { token: admin });
      await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { revision: current.body.draftRevision, document: tight } });

      const check = await t.call(`/api/templates/${id}/check`, { method: 'POST', token: admin });
      assert.deepEqual(check.body.errors, []);
      assert.ok(check.body.warnings.some((w: string) => /Texto: com nome e curso longos, o texto não cabe/.test(w)));

      const published = await t.call(`/api/templates/${id}/publish`, { method: 'POST', token: admin, json: { notes: 'primeira' } });
      assert.equal(published.status, 201, JSON.stringify(published.body));
      assert.equal(published.body.version.number, 1);
      assert.equal(published.body.version.current, true);
      assert.ok(published.body.warnings.length > 0);

      const detail = await t.call(`/api/templates/${id}`, { token: admin });
      assert.equal(detail.body.unpublishedChanges, false);
    });

    it('nova publicação = versão 2; restaurar a 1 copia para o rascunho sem publicar', async () => {
      const current = await t.call(`/api/templates/${id}`, { token: admin });
      await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { revision: current.body.draftRevision, document: withName } });
      const v2 = await t.call(`/api/templates/${id}/publish`, { method: 'POST', token: admin, json: {} });
      assert.equal(v2.body.version.number, 2);

      const versions = await t.call(`/api/templates/${id}/versions`, { token: admin });
      assert.deepEqual(versions.body.items.map((v: { number: number; current: boolean }) => [v.number, v.current]), [
        [2, true],
        [1, false],
      ]);
      const v1 = versions.body.items[1];
      const restored = await t.call(`/api/templates/${id}/restore/${v1.id}`, { method: 'POST', token: admin });
      assert.equal(restored.status, 200);
      assert.equal(restored.body.currentVersion.number, 2);
      assert.equal(restored.body.unpublishedChanges, true);
      assert.equal(restored.body.draft.pages[0].elements[0].height, 20);
    });

    it('duplicar a partir de uma versão, já vinculando a outro curso', async () => {
      const [other] = await t.db.query<{ id: string }>(
        `insert into public.courses (name, name_key, default_hours) values ('Word', 'word', 4) returning id`
      );
      const versions = await t.call(`/api/templates/${id}/versions`, { token: admin });
      const copy = await t.call(`/api/templates/${id}/duplicate`, {
        method: 'POST',
        token: admin,
        json: { versionId: versions.body.items[0].id, courseId: other.id },
      });
      assert.equal(copy.status, 201, JSON.stringify(copy.body));
      assert.equal(copy.body.name, 'Certificado Parceiro (cópia)');
      assert.equal(copy.body.currentVersion, null);
      assert.deepEqual(copy.body.courses, [{ id: other.id, name: 'Word' }]);
    });

    it('vincular ao curso e à edição; arquivado não pode ser escolhido nem editado', async () => {
      const linked = await t.call(`/api/courses/${ids.courseId}/template`, { method: 'PUT', token: admin, json: { templateId: id } });
      assert.deepEqual(linked.body, { templateId: id });
      assert.equal((await effectiveTemplate(t.db, ids.editionId))!.templateId, id);

      const list = await t.call('/api/templates', { token: admin });
      const standard = list.body.items.find((x: { name: string }) => x.name === DEFAULT_TEMPLATE_NAME);
      await t.call(`/api/editions/${ids.editionId}/template`, { method: 'PUT', token: admin, json: { templateId: standard.id } });
      assert.equal((await effectiveTemplate(t.db, ids.editionId))!.templateId, standard.id);

      const archived = await t.call(`/api/templates/${id}/archive`, { method: 'POST', token: admin });
      assert.equal(archived.body.archived, true);
      const edit = await t.call(`/api/templates/${id}`, { method: 'PATCH', token: admin, json: { name: 'Outro' } });
      assert.equal(edit.status, 409);
      const choose = await t.call(`/api/courses/${ids.courseId}/template`, { method: 'PUT', token: admin, json: { templateId: id } });
      assert.equal(choose.status, 409);
      assert.equal((await t.call('/api/templates?archived=1', { token: admin })).body.items.length, 1);
      await t.call(`/api/templates/${id}/unarchive`, { method: 'POST', token: admin });

      const actions = await t.db.query<{ action: string }>(
        `select action from public.audit_log where entity_id = $1 and action like 'template.%' order by id`,
        [id]
      );
      assert.deepEqual(
        actions.map((a) => a.action),
        ['template.create', 'template.publish', 'template.publish', 'template.restore', 'template.archive', 'template.unarchive']
      );
    });

    it('prévia de um documento ainda não salvo, com dados de exemplo e problema no cabeçalho', async () => {
      const res = await fetch(`${t.url}/api/templates/preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: doc([{ variable: 'nome' }, { variable: 'aluno_uf' }]), values: { aluno_uf: '' } }),
      });
      assert.equal(res.status, 200);
      const problems = JSON.parse(decodeURIComponent(res.headers.get('x-certificate-problems')!));
      assert.deepEqual(problems, ['{aluno_uf} está vazia']);
    });
  });

  // -------------------------------------------------------------------
  describe('imagens e fontes', () => {
    it('imagem: dimensões lidas, mesmo arquivo = mesmo asset, link assinado', async () => {
      const send = () => t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: 'logo.png', bytes: PNG, type: 'image/png' } }) });
      const first = await send();
      assert.equal(first.status, 201, JSON.stringify(first.body));
      assert.deepEqual([first.body.kind, first.body.width, first.body.height, first.body.lowResolution], ['image', 1, 1, true]);
      const again = await send();
      assert.equal(again.status, 200);
      assert.equal(again.body.id, first.body.id);
      const url = await t.call(`/api/template-assets/${first.body.id}/url`, { token: admin });
      assert.match(url.body.url, /^memory:\/\/images\//);

      const one = await t.call(`/api/template-assets/${first.body.id}`, { token: admin });
      assert.deepEqual([one.body.id, one.body.width, one.body.storagePath], [first.body.id, 1, undefined]);
      const file = await fetch(`${t.url}/api/template-assets/${first.body.id}/file`, { headers: { Authorization: `Bearer ${admin}` } });
      assert.equal(file.headers.get('content-type'), 'image/png');
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PNG);
      const none = await fetch(`${t.url}/api/template-assets/${first.body.id}/file`);
      assert.equal(none.status, 401);
    });

    it('WEBP, AVIF e SVG viram PNG no upload; o nome original fica', async () => {
      // different colors, so each one is a new asset
      const square = (g: number) => sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 200, g, b: 0, alpha: 0.5 } } });
      const files = [
        { name: 'logo.webp', bytes: await square(0).webp().toBuffer(), type: 'image/webp', size: [40, 20] },
        { name: 'logo.avif', bytes: await square(120).avif().toBuffer(), type: 'image/avif', size: [40, 20] },
        {
          name: 'logo.svg',
          bytes: Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>'),
          type: 'image/svg+xml',
          size: [3000, 1500],
        },
      ];
      for (const f of files) {
        const res = await t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: f.name, bytes: f.bytes, type: f.type } }) });
        assert.equal(res.status, 201, `${f.name}: ${JSON.stringify(res.body)}`);
        assert.deepEqual([res.body.kind, res.body.mime, res.body.originalName, res.body.width, res.body.height], ['image', 'image/png', f.name, ...f.size]);
        const [row] = await t.db.query<{ storage_path: string }>('select storage_path from public.template_assets where id = $1', [res.body.id]);
        assert.match(row.storage_path, /\.png$/);
        const meta = await sharp(t.templateStore.files.get(row.storage_path)!).metadata();
        assert.deepEqual([meta.format, meta.hasAlpha], ['png', true]);
      }

      const broken = await t.call('/api/template-assets', {
        method: 'POST',
        token: admin,
        body: form({ file: { name: 'quebrado.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect'), type: 'image/svg+xml' } }),
      });
      assert.equal(broken.status, 400);
    });

    it('miniatura: WEBP pequeno, feito no upload ou no primeiro pedido; PDF não tem', async () => {
      const big = await sharp({ create: { width: 1600, height: 800, channels: 4, background: { r: 10, g: 90, b: 200, alpha: 1 } } }).png().toBuffer();
      const res = await t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: 'grande.png', bytes: big, type: 'image/png' } }) });
      assert.equal(res.status, 201);
      const [row] = await t.db.query<{ storage_path: string }>('select storage_path from public.template_assets where id = $1', [res.body.id]);
      const thumbPath = row.storage_path.replace(/^images\//, 'thumbs/').replace(/\.png$/, '.webp');
      assert.ok(t.templateStore.files.has(thumbPath), 'feita no upload');

      const get = () => fetch(`${t.url}/api/template-assets/${res.body.id}/thumbnail`, { headers: { Authorization: `Bearer ${admin}` } });
      const first = await get();
      assert.equal(first.status, 200);
      assert.equal(first.headers.get('content-type'), 'image/webp');
      assert.match(first.headers.get('cache-control') ?? '', /immutable/);
      const meta = await sharp(Buffer.from(await first.arrayBuffer())).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 320, 160]);

      // an image sent before thumbnails existed: made on the first request
      t.templateStore.files.delete(thumbPath);
      assert.equal((await get()).status, 200);
      assert.ok(t.templateStore.files.has(thumbPath), 'feita no primeiro pedido');

      const pdf = await PDFDocument.create();
      pdf.addPage([600, 400]);
      const bg = await t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: 'fundo.pdf', bytes: Buffer.from(await pdf.save()), type: 'application/pdf' } }) });
      const none = await fetch(`${t.url}/api/template-assets/${bg.body.id}/thumbnail`, { headers: { Authorization: `Bearer ${admin}` } });
      assert.equal(none.status, 400);
    });

    it('PDF guarda só a 1ª página; arquivo de outro tipo é recusado', async () => {
      const source = await PDFDocument.create();
      source.addPage([842, 595]);
      source.addPage([595, 842]);
      const res = await t.call('/api/template-assets', {
        method: 'POST',
        token: admin,
        body: form({ file: { name: 'fundo.pdf', bytes: await source.save(), type: 'application/pdf' } }),
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.deepEqual([res.body.kind, res.body.width, res.body.height], ['pdf_background', 842, 595]);
      const [row] = await t.db.query<{ storage_path: string }>('select storage_path from public.template_assets where id = $1', [res.body.id]);
      assert.equal((await PDFDocument.load(t.templateStore.files.get(row.storage_path)!)).getPageCount(), 1);

      const text = await t.call('/api/template-assets', {
        method: 'POST',
        token: admin,
        body: form({ file: { name: 'nota.txt', bytes: new TextEncoder().encode('oi'), type: 'text/plain' } }),
      });
      assert.equal(text.status, 400);
    });

    it('fonte nova: regular obrigatória, arquivo precisa ser fonte de verdade, sem nome repetido', async () => {
      const regular = new Uint8Array(fs.readFileSync(path.join(BUILTIN_FONT_DIR, 'Montserrat-Regular.ttf')));
      const noRegular = await t.call('/api/fonts', { method: 'POST', token: admin, body: form({ family: 'Minha Fonte' }) });
      assert.equal(noRegular.status, 422);

      const fake = await t.call('/api/fonts', {
        method: 'POST',
        token: admin,
        body: form({ family: 'Minha Fonte', regular: { name: 'x.ttf', bytes: PNG, type: 'font/ttf' } }),
      });
      assert.equal(fake.status, 400);
      assert.match(fake.body.error, /\.ttf ou \.otf/);

      const ok = await t.call('/api/fonts', {
        method: 'POST',
        token: admin,
        body: form({ family: 'Minha Fonte', regular: { name: 'MinhaFonte.ttf', bytes: regular, type: 'font/ttf' } }),
      });
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.deepEqual(ok.body.variants, { regular: true, bold: false, italic: false, boldItalic: false });

      const dup = await t.call('/api/fonts', {
        method: 'POST',
        token: admin,
        body: form({ family: 'minha fonte', regular: { name: 'MinhaFonte.ttf', bytes: regular, type: 'font/ttf' } }),
      });
      assert.equal(dup.status, 409);

      const off = await t.call(`/api/fonts/${ok.body.id}`, { method: 'PATCH', token: admin, json: { active: false } });
      assert.equal(off.body.active, false);
      const families = (await t.call('/api/fonts', { token: admin })).body.items.map((f: { family: string }) => f.family);
      assert.equal(families.length, 11);
      assert.ok(!families.includes('Minha Fonte'));
      const items = (await t.call('/api/fonts', { token: admin })).body.items as { id: string; family: string; usedBy: number; variants: Record<string, boolean> }[];
      const montserrat = items.find((f) => f.family === 'Montserrat')!;
      assert.ok(montserrat.usedBy >= 2);
      const files = await t.call(`/api/fonts/${montserrat.id}/files`, { token: admin });
      assert.deepEqual(Object.keys(files.body).sort(), ['bold', 'boldItalic', 'italic', 'regular']);
      assert.deepEqual(items.find((f) => f.family === 'Great Vibes')!.variants, { regular: true, bold: false, italic: false, boldItalic: false });

      // the file itself: built-in from the repository copy, uploaded from the bucket
      const bold = await fetch(`${t.url}/api/fonts/${montserrat.id}/files/bold`, { headers: { Authorization: `Bearer ${admin}` } });
      assert.equal(bold.headers.get('content-type'), 'font/ttf');
      assert.deepEqual(Buffer.from(await bold.arrayBuffer()), fs.readFileSync(path.join(BUILTIN_FONT_DIR, 'Montserrat-Bold.ttf')));
      const mine = await fetch(`${t.url}/api/fonts/${ok.body.id}/files/regular`, { headers: { Authorization: `Bearer ${admin}` } });
      assert.deepEqual(new Uint8Array(await mine.arrayBuffer()), regular);
      assert.equal((await t.call(`/api/fonts/${ok.body.id}/files/bold`, { token: admin })).status, 404);
      assert.equal((await t.call(`/api/fonts/${ok.body.id}/files/heavy`, { token: admin })).status, 404);
    });
  });

  // -------------------------------------------------------------------
  describe('biblioteca de logos', () => {
    it('grupos com variações: criar, renomear, mover, trocar imagem e remover sem apagar a imagem', async () => {
      const image = await t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: 'logo.png', bytes: PNG, type: 'image/png' } }) });
      const other = await t.call('/api/template-assets', {
        method: 'POST',
        token: admin,
        body: form({ file: { name: 'branco.png', bytes: Buffer.concat([Buffer.from(PNG), Buffer.from([0])]), type: 'image/png' } }),
      });
      assert.notEqual(other.body.id, image.body.id);
      const source = await PDFDocument.create();
      source.addPage([842, 595]);
      const pdf = await t.call('/api/template-assets', {
        method: 'POST',
        token: admin,
        body: form({ file: { name: 'logo-fundo.pdf', bytes: await source.save(), type: 'application/pdf' } }),
      });

      const valley = await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: '  Rio Pomba   Valley ' } });
      assert.equal(valley.status, 201, JSON.stringify(valley.body));
      assert.deepEqual([valley.body.name, valley.body.logos], ['Rio Pomba Valley', []]);
      assert.equal((await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: 'rio pomba valley' } })).status, 409);
      assert.equal((await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: ' ' } })).status, 422);
      const multiverso = await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: 'Multiverso' } });

      const padrao = await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId: valley.body.id, name: 'Padrão', assetId: image.body.id } });
      assert.equal(padrao.status, 201, JSON.stringify(padrao.body));
      assert.deepEqual([padrao.body.name, padrao.body.groupId, padrao.body.asset.id, padrao.body.asset.width], ['Padrão', valley.body.id, image.body.id, 1]);
      const branco = await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId: valley.body.id, name: 'Branco', assetId: image.body.id } });
      assert.equal(branco.status, 201);
      // a PDF background is not a logo; group and image must exist
      assert.equal((await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId: valley.body.id, name: 'PDF', assetId: pdf.body.id } })).status, 422);
      assert.equal((await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId: valley.body.id, name: 'X' } })).status, 422);
      assert.equal(
        (await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId: '00000000-0000-4000-8000-000000000000', name: 'X', assetId: image.body.id } })).status,
        404
      );

      const list = await t.call('/api/logo-groups', { token: admin });
      assert.deepEqual(
        list.body.items.map((g: { name: string; logos: { name: string }[] }) => [g.name, g.logos.map((l) => l.name)]),
        [
          ['Multiverso', []],
          ['Rio Pomba Valley', ['Padrão', 'Branco']],
        ]
      );

      const swapped = await t.call(`/api/logos/${branco.body.id}`, { method: 'PATCH', token: admin, json: { assetId: other.body.id, name: 'Branco (fundo escuro)' } });
      assert.deepEqual([swapped.body.name, swapped.body.asset.id], ['Branco (fundo escuro)', other.body.id]);
      const moved = await t.call(`/api/logos/${branco.body.id}`, { method: 'PATCH', token: admin, json: { groupId: multiverso.body.id } });
      assert.equal(moved.body.groupId, multiverso.body.id);
      assert.equal((await t.call(`/api/logos/${branco.body.id}`, { method: 'PATCH', token: admin, json: { assetId: pdf.body.id } })).status, 422);

      const renamed = await t.call(`/api/logo-groups/${valley.body.id}`, { method: 'PATCH', token: admin, json: { name: 'RPV' } });
      assert.equal(renamed.body.name, 'RPV');
      assert.equal((await t.call(`/api/logo-groups/${valley.body.id}`, { method: 'PATCH', token: admin, json: { name: 'multiverso' } })).status, 409);

      assert.equal((await t.call(`/api/logos/${padrao.body.id}`, { method: 'DELETE', token: admin })).status, 204);
      assert.equal((await t.call(`/api/logos/${padrao.body.id}`, { method: 'DELETE', token: admin })).status, 404);
      assert.equal((await t.call(`/api/logo-groups/${multiverso.body.id}`, { method: 'DELETE', token: admin })).status, 204);
      const [{ count }] = await t.db.query<{ count: number }>('select count(*)::int as count from public.logos');
      assert.equal(count, 0);
      // the images stay: templates may use them
      assert.equal((await t.call(`/api/template-assets/${image.body.id}`, { token: admin })).status, 200);
      assert.equal((await t.call(`/api/template-assets/${other.body.id}`, { token: admin })).status, 200);

      const actions = await t.db.query<{ action: string }>(`select action from public.audit_log where entity in ('logo', 'logo_group') order by created_at, id`);
      assert.ok(actions.some((a) => a.action === 'logo.update'));
      assert.ok(actions.some((a) => a.action === 'logo_group.delete'));
    });

    it('logos: ordem por arrastar; novo e movido entram no fim; lista desatualizada é recusada', async () => {
      const image = await t.call('/api/template-assets', { method: 'POST', token: admin, body: form({ file: { name: 'logo.png', bytes: PNG, type: 'image/png' } }) });
      const a = await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: 'Ordem A' } });
      const b = await t.call('/api/logo-groups', { method: 'POST', token: admin, json: { name: 'Ordem B' } });
      const add = async (groupId: string, name: string) =>
        (await t.call('/api/logos', { method: 'POST', token: admin, json: { groupId, name, assetId: image.body.id } })).body.id as string;
      const [x, y, z] = [await add(a.body.id, 'X'), await add(a.body.id, 'Y'), await add(a.body.id, 'Z')];
      const names = async (groupId: string) =>
        ((await t.call('/api/logo-groups', { token: admin })).body.items as { id: string; logos: { name: string }[] }[])
          .find((g) => g.id === groupId)!
          .logos.map((l) => l.name);
      assert.deepEqual(await names(a.body.id), ['X', 'Y', 'Z']);

      const order = (groupId: string, logoIds: unknown) => t.call(`/api/logo-groups/${groupId}/order`, { method: 'PUT', token: admin, json: { logoIds } });
      const sorted = await order(a.body.id, [z, x, y]);
      assert.equal(sorted.status, 200, JSON.stringify(sorted.body));
      assert.deepEqual(sorted.body.logos.map((l: { name: string }) => l.name), ['Z', 'X', 'Y']);
      assert.deepEqual(await names(a.body.id), ['Z', 'X', 'Y']);

      await add(a.body.id, 'W');
      assert.deepEqual(await names(a.body.id), ['Z', 'X', 'Y', 'W']);
      await add(b.body.id, 'B1');
      await t.call(`/api/logos/${z}`, { method: 'PATCH', token: admin, json: { groupId: b.body.id } });
      assert.deepEqual(await names(b.body.id), ['B1', 'Z']);

      // missing, repeated or from another group: the list is stale
      assert.equal((await order(a.body.id, [x, y])).status, 409);
      assert.equal((await order(a.body.id, [x, x, y])).status, 409);
      assert.equal((await order(a.body.id, [x, y, z])).status, 409);
      assert.equal((await order(a.body.id, 'x')).status, 409);
      const actions = await t.db.query<{ action: string }>(`select action from public.audit_log where action = 'logo_group.reorder'`);
      assert.equal(actions.length, 1);
    });
  });
});
