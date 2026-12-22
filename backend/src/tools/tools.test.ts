// M10 — tools with the database, history and exports (plans F4–F7, C8),
// through the real API on the real schema (PGlite), with in-memory buckets.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { startTestApp, type TestApp } from '../testing/testApp';
import { seedTemplates } from '../templates/seed';
import { cleanupToolRuns } from './history';
import { csvCell } from '../exports/exports';

/** A PDF whose pages say the given texts (one per page). */
async function textPdf(texts: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of texts) {
    const page = doc.addPage([600, 300]);
    text.split('\n').forEach((line, i) => page.drawText(line, { x: 20, y: 250 - i * 20, size: 12, font }));
  }
  return doc.save();
}

const pageCount = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

describe('ferramentas com banco, histórico e exportações (M10)', () => {
  let t: TestApp;
  let admin: string;
  let otherAdmin: string;
  let owner: string;
  let course: { id: string; name: string };
  let edition: { id: string };
  let other: { id: string };
  let otherEdition: { id: string };
  const certs: Record<string, string> = {};

  const post = (path: string, json: unknown, token = admin) => t.call(path, { method: 'POST', token, json });

  async function drive(first: any, token = admin): Promise<any> {
    let job = first;
    for (let guard = 0; guard < 100 && job.status !== 'done'; guard++) {
      const path = job.nextPart !== null ? `/api/jobs/${job.id}/parts/${job.nextPart}` : `/api/jobs/${job.id}/assemble`;
      const res = await post(path, {}, token);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      job = res.body;
    }
    assert.equal(job.status, 'done');
    return job;
  }

  /** The final file of a done job, read back from the in-memory bucket. */
  function resultBytes(job: { result: { download: { url: string } } }): Uint8Array {
    const path = decodeURIComponent(job.result.download.url.replace(/^memory:\/\//, '').replace(/\?.*$/, ''));
    const bytes = t.store.files.get(path);
    assert.ok(bytes, `arquivo final ausente: ${path}`);
    return bytes;
  }

  async function addCertificate(courseId: string, editionId: string, name: string) {
    const [student] = await t.db.query<{ id: string }>(
      `insert into public.students (name, name_key, homonym_seq)
       values ($1, $2, (select coalesce(max(homonym_seq), 0) + 1 from public.students where name_key = $2)) returning id`,
      [formatPersonName(name), nameKey(name)]
    );
    const [certificate] = await t.db.query<{ id: string }>(
      `insert into public.certificates (student_id, course_id, edition_id, completion_date)
       values ($1, $2, $3, '2026-11-20') returning id`,
      [student.id, courseId, editionId]
    );
    return certificate.id;
  }

  /** Test setup only: a certificate "signed", bypassing the batch flow (triggers off). */
  async function markSigned(id: string, text: string) {
    const path = `signed/${id}.pdf`;
    await t.certificateStore.put(path, await textPdf([`ASSINADO ${text}`]), 'application/pdf');
    await t.db.tx(async (tx) => {
      await tx.query("set local session_replication_role = 'replica'");
      await tx.query(
        `update public.certificates c
            set status = 'signed', signed_path = $2, signed_at = now(), registration_year = 2026,
                registration_number = public.next_registration_number(c.course_id, 2026::smallint),
                printed_name = 'x', printed_course = 'x', printed_hours = 8, printed_date = 'x', page_count = 1,
                template_version_id = (select v.id from public.template_versions v limit 1)
          where id = $1`,
        [id, path]
      );
    });
  }

  before(async () => {
    t = await startTestApp({ chunk: 2 });
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    otherAdmin = t.login(await t.db.createUser({ role: 'admin', name: 'Beto Admin' }));
    owner = t.login(await t.db.createUser({ role: 'owner', name: 'Olga Owner' }), { aal: 'aal2', hasVerifiedFactor: true });
    await seedTemplates(t.db, t.templateStore);
    course = (await post('/api/courses', { name: 'Excel Básico', defaultHours: 8, defaultModality: 'live_online' })).body;
    edition = (await post(`/api/courses/${course.id}/editions`, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30' })).body;
    other = (await post('/api/courses', { name: 'Fluência em IA', defaultHours: 20, defaultModality: 'live_online' })).body;
    otherEdition = (await post(`/api/courses/${other.id}/editions`, { name: 'Turma 1', startsOn: '2026-10-01', endsOn: '2026-10-30' })).body;
    certs.bruno = await addCertificate(course.id, edition.id, 'bruno alves');
    certs.ana = await addCertificate(course.id, edition.id, 'ANA LIMA');
    certs.carla = await addCertificate(course.id, edition.id, '=carla dias');
    certs.davi = await addCertificate(other.id, otherEdition.id, 'davi reis souza');
    await markSigned(certs.bruno, 'Bruno Alves');
    // canceled: never generated nor exported as active
    certs.caida = await addCertificate(course.id, edition.id, 'eva caida');
    await t.db.query("update public.certificates set status = 'canceled', canceled_at = now(), cancel_reason = 'teste' where id = $1", [certs.caida]);
  });
  after(() => t.close());

  // -------------------------------------------------------------------
  // F6 — generator with the database
  // -------------------------------------------------------------------

  it('gerador do banco em ZIP: pastas Curso/Edição, assinado do Storage, pendente "-sem-assinatura"', async () => {
    const created = await post('/api/jobs/generate', { source: 'database', format: 'zip', filters: { course: course.id } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const done = await drive(created.body);
    assert.equal(done.result.failures.length, 0, JSON.stringify(done.result.failures));
    assert.equal(done.result.successes.length, 3, 'o cancelado fica de fora');
    const zip = await JSZip.loadAsync(resultBytes(done));
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
    assert.deepEqual(names, [
      'Excel Básico/Turma Nov2026/Ana Lima-Excel Básico-sem-assinatura.pdf',
      'Excel Básico/Turma Nov2026/Bruno Alves-Excel Básico.pdf',
      'Excel Básico/Turma Nov2026/Carla Dias-Excel Básico-sem-assinatura.pdf',
    ]);
    // the signed one is the file from the bucket, byte for byte
    const signed = await zip.files['Excel Básico/Turma Nov2026/Bruno Alves-Excel Básico.pdf'].async('uint8array');
    assert.deepEqual(signed, t.certificateStore.files.get(`signed/${certs.bruno}.pdf`));
  });

  it('gerador do banco em PDF único, na ordem manual dos ids; sem filtro nem seleção é recusado', async () => {
    const created = await post('/api/jobs/generate', {
      source: 'database',
      format: 'merged',
      order: 'manual',
      certificateIds: [certs.davi, certs.bruno, certs.ana],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const done = await drive(created.body);
    assert.deepEqual(
      done.result.successes.map((s: any) => s.name),
      ['Davi Reis Souza', 'Bruno Alves', 'Ana Lima']
    );
    assert.equal(done.result.download.fileName, 'certificados-sem-assinatura.pdf');
    assert.equal(await pageCount(resultBytes(done)), 3);

    assert.equal((await post('/api/jobs/generate', { source: 'database', format: 'zip', filters: {} })).body.code, 'no_filter');
    const canceled = await post('/api/jobs/generate', { source: 'database', format: 'zip', certificateIds: [certs.caida] });
    assert.equal(canceled.status, 422);
    assert.equal(canceled.body.code, 'canceled');
  });

  it('agrupador mistura arquivo enviado e certificados do banco', async () => {
    const form = new FormData();
    form.append('files', new Blob([Buffer.from(await textPdf(['capa', 'capa 2']))], { type: 'application/pdf' }), 'capa.pdf');
    form.append('order', JSON.stringify([0, { certificate: certs.bruno }, { certificate: certs.ana }]));
    form.append('fileName', 'Turma completa');
    const created = await t.call('/api/jobs/merge', { method: 'POST', token: admin, body: form });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const done = await drive(created.body);
    assert.equal(done.result.pageCount, 4);
    assert.equal(done.result.download.fileName, 'Turma completa.pdf');

    const bad = new FormData();
    bad.append('order', JSON.stringify([{ certificate: certs.caida }]));
    assert.equal((await t.call('/api/jobs/merge', { method: 'POST', token: admin, body: bad })).status, 422);
  });

  // -------------------------------------------------------------------
  // C8 — bulk download
  // -------------------------------------------------------------------

  it('download em massa: só os assinados da edição, em pastas; sem assinados é recusado', async () => {
    const created = await post('/api/jobs/bulk-download', { edition: edition.id });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const done = await drive(created.body);
    assert.equal(done.result.download.fileName, 'Excel Básico - Turma Nov2026 - assinados.zip');
    const zip = await JSZip.loadAsync(resultBytes(done));
    assert.deepEqual(
      Object.keys(zip.files).filter((n) => !zip.files[n].dir),
      ['Excel Básico/Turma Nov2026/Bruno Alves-Excel Básico.pdf']
    );
    const none = await post('/api/jobs/bulk-download', { course: other.id });
    assert.equal(none.status, 422);
    assert.equal(none.body.code, 'empty_selection');
  });

  // -------------------------------------------------------------------
  // F7 — names recognized in the database
  // -------------------------------------------------------------------

  it('reconhecimento pelo banco: nome mais longo vence, apelido conta, empate não chuta', async () => {
    // alias of a merged student + two people whose names tie on the page
    const [ana] = await t.db.query<{ student_id: string }>('select student_id from public.certificates where id = $1', [certs.ana]);
    await t.db.query('insert into public.student_aliases (student_id, name_key) values ($1, $2)', [ana.student_id, nameKey('Ana Lima Souza Antiga')]);
    await addCertificate(other.id, otherEdition.id, 'joão pedro');
    await addCertificate(other.id, otherEdition.id, 'maria clara');

    const res = await post('/api/tools/recognize', {
      texts: [
        'Certificamos que DAVI REIS SOUZA concluiu o curso Fluência em IA com carga horária de 20 horas',
        'Certificamos que Ana Lima Souza Antiga concluiu o curso EXCEL BÁSICO',
        'Certificamos que João Pedro e Maria Clara concluíram o curso Excel Básico',
        'PROTOCOLO DE ASSINATURA',
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.pages[0], { name: 'Davi Reis Souza', course: 'Fluência em IA', source: 'database' });
    assert.deepEqual(res.body.pages[1], { name: 'Ana Lima', course: 'Excel Básico', source: 'database' });
    assert.equal(res.body.pages[2], null);
    assert.match(res.body.notes[0], /página 3: empate entre alunos João Pedro \/ Maria Clara/);
    assert.equal(res.body.pages[3], null);
  });

  it('separador nomeia pelo banco e grava o histórico com a configuração', async () => {
    const pdf = await textPdf([
      'Certificamos que DAVI REIS SOUZA concluiu o curso Fluência em IA',
      'Certificamos que ana lima concluiu o curso Excel Basico',
      'PROTOCOLO DE ASSINATURA',
    ]);
    const config = {
      rules: [{ select: { kind: 'detected', detector: 'certisign-tail' }, role: 'attach', position: 'after' }],
      mode: { kind: 'single' },
      output: 'zip',
      naming: { kind: 'recognize' },
    };
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(pdf)], { type: 'application/pdf' }), 'retorno.pdf');
    form.append('config', JSON.stringify(config));
    const created = await t.call('/api/jobs/split', { method: 'POST', token: otherAdmin, body: form });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const done = await drive(created.body, otherAdmin);
    assert.deepEqual(
      done.result.files.map((f: any) => f.fileName),
      ['Davi Reis Souza-Fluência em IA.pdf', 'Ana Lima-Excel Básico.pdf']
    );

    const history = await t.call('/api/tool-runs?tool=split', { token: admin });
    assert.equal(history.status, 200);
    assert.equal(history.body.items.length, 1);
    const run = history.body.items[0];
    assert.equal(run.createdBy.name, 'Beto Admin');
    assert.equal(run.status, 'done');
    assert.deepEqual(run.inputs, [{ name: 'retorno.pdf', size: pdf.length, pages: 3 }]);
    assert.equal(run.summary.files, 2);
    assert.equal(run.summary.recognized, 2);
    assert.equal(run.settings.config.rules[0].select.detector, 'certisign-tail', 'repetir usa a configuração enviada');
    assert.equal(run.output.name, 'retorno-separado.zip');
  });

  // -------------------------------------------------------------------
  // F4 — history
  // -------------------------------------------------------------------

  it('histórico: todas as ferramentas, filtros, download e expiração após 7 dias', async () => {
    const all = await t.call('/api/tool-runs', { token: owner });
    const tools = all.body.items.map((r: any) => r.tool).sort();
    assert.deepEqual(tools, ['bulk_download', 'generate', 'generate', 'merge', 'split']);
    assert.ok(all.body.users.some((u: any) => u.name === 'Beto Admin'));
    const generate = all.body.items.find((r: any) => r.tool === 'generate' && r.settings.order === 'manual');
    assert.deepEqual(generate.settings.certificateIds, [certs.davi, certs.bruno, certs.ana]);
    assert.equal(generate.summary.signed, 1);

    const byUser = await t.call(`/api/tool-runs?user=${all.body.users.find((u: any) => u.name === 'Beto Admin').id}`, { token: admin });
    assert.equal(byUser.body.total, 1);
    assert.equal((await t.call('/api/tool-runs?tool=nada', { token: admin })).status, 422);

    const run = all.body.items.find((r: any) => r.tool === 'split');
    const link = await t.call(`/api/tool-runs/${run.id}/download`, { token: admin });
    assert.equal(link.status, 200, JSON.stringify(link.body));
    assert.match(link.body.url, /^memory:\/\/jobs\//);

    // job linked to the run
    const [job] = await t.db.query<{ tool_run_id: string }>('select tool_run_id from public.processing_jobs where id = $1', [run.jobId]);
    assert.equal(job.tool_run_id, run.id);

    // 8 days later: the file goes, the row stays as "expirado" (idempotent)
    const path = decodeURIComponent(link.body.url.replace(/^memory:\/\//, '').replace(/\?.*$/, ''));
    assert.ok(t.store.files.has(path));
    const later = Date.now() + 8 * 86_400_000;
    const first = await cleanupToolRuns(t.db, t.store, later);
    assert.equal(first.errors, 0);
    assert.ok(first.cleaned >= 5);
    assert.equal(t.store.files.has(path), false);
    assert.deepEqual(await cleanupToolRuns(t.db, t.store, later), { cleaned: 0, errors: 0 });
    const expired = await t.call(`/api/tool-runs/${run.id}`, { token: admin });
    assert.equal(expired.body.expired, true);
    assert.equal((await t.call(`/api/tool-runs/${run.id}/download`, { token: admin })).status, 410);
  });

  it('histórico registra o trabalho que falhou de vez', async () => {
    const fred = await addCertificate(course.id, edition.id, 'fred gomes');
    const created = await post('/api/jobs/generate', { source: 'database', format: 'merged', certificateIds: [fred] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    // the certificate is canceled after the selection: the part reports it as a failure (no file)
    await t.db.query("update public.certificates set status = 'canceled', canceled_at = now(), cancel_reason = 'x' where id = $1", [fred]);
    const done = await drive(created.body);
    assert.equal(done.result.successes.length, 0);
    assert.match(done.result.failures[0].reason, /cancelado depois da seleção/);
    const runs = await t.call('/api/tool-runs?tool=generate', { token: admin });
    const run = runs.body.items[0];
    assert.equal(run.output, null);
    assert.equal(run.expired, true);
    assert.equal(run.summary.failureCount, 1);
  });

  // -------------------------------------------------------------------
  // F5 — presets
  // -------------------------------------------------------------------

  it('predefinições: salvar, listar, nome único, só o owner ou quem criou altera/apaga', async () => {
    const config = { rules: [{ select: { kind: 'pages', from: 'last' }, role: 'attach' }], mode: { kind: 'everyN', n: 2 }, output: 'zip', naming: { kind: 'pages' } };
    const created = await post('/api/tool-presets', { tool: 'split', name: 'Template de 2 folhas', config });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.canEdit, true);
    assert.equal(created.body.config.rules[0].position, 'after', 'configuração normalizada');

    assert.equal((await post('/api/tool-presets', { tool: 'split', name: 'Template de 2 folhas', config })).status, 409);
    assert.equal((await post('/api/tool-presets', { tool: 'split', name: 'Ruim', config: { rules: 'x' } })).status, 422);
    assert.equal((await post('/api/tool-presets', { tool: 'split', name: '', config })).status, 422);

    const listed = await t.call('/api/tool-presets?tool=split', { token: otherAdmin });
    assert.equal(listed.body.length, 1);
    assert.equal(listed.body[0].canEdit, false, 'de outro admin');
    const id = created.body.id;
    assert.equal((await t.call(`/api/tool-presets/${id}`, { method: 'DELETE', token: otherAdmin })).status, 403);
    assert.equal(
      (await t.call(`/api/tool-presets/${id}`, { method: 'PATCH', token: otherAdmin, json: { name: 'Meu' } })).status,
      403
    );
    const renamed = await t.call(`/api/tool-presets/${id}`, { method: 'PATCH', token: admin, json: { name: 'Duas folhas' } });
    assert.equal(renamed.body.name, 'Duas folhas');
    assert.equal((await t.call(`/api/tool-presets/${id}`, { method: 'DELETE', token: owner })).status, 200);
    assert.equal((await t.call('/api/tool-presets?tool=split', { token: admin })).body.length, 0);
  });

  // -------------------------------------------------------------------
  // C8 — exports
  // -------------------------------------------------------------------

  it('exporta certificados em CSV com os filtros da lista, sem fórmulas', async () => {
    const res = await fetch(`${t.url}/api/exports/certificates?format=csv&course=${course.id}&status=pending,signed`, {
      headers: { Authorization: `Bearer ${admin}` },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition') ?? '', /certificados-\d{4}-\d{2}-\d{2}\.csv/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'BOM para o Excel');
    const lines = new TextDecoder().decode(bytes).replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0].split(';')[0], 'Aluno');
    assert.equal(lines.length, 4, 'cabeçalho + 3 (o cancelado não entra no filtro)');
    assert.ok(lines.some((l) => l.startsWith('Bruno Alves;') && l.includes(';Assinado;')));
    assert.equal(csvCell('=SOMA(A1)'), "'=SOMA(A1)");
    assert.equal(csvCell('a;b'), '"a;b"');
    assert.equal(csvCell(8.5), '8,5');
  });

  it('exporta alunos em Excel sem telefone e nascimento (LGPD); cursos e edições também', async () => {
    const [davi] = await t.db.query<{ student_id: string }>('select student_id from public.certificates where id = $1', [certs.davi]);
    await t.db.query("update public.students set phone = '32999990000', birth_date = '2000-01-02', city = 'Cataguases', state = 'MG' where id = $1", [
      davi.student_id,
    ]);
    const res = await fetch(`${t.url}/api/exports/students?format=xlsx&course=${other.id}`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(res.status, 200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await res.arrayBuffer()) as never);
    const sheet = workbook.worksheets[0];
    const header = (sheet.getRow(1).values as unknown[]).slice(1);
    assert.deepEqual(header, ['Nome', 'E-mail', 'Cidade', 'UF', 'Certificados', 'Cursos', 'Cadastrado em']);
    const rows: unknown[][] = [];
    sheet.eachRow((row, n) => n > 1 && rows.push((row.values as unknown[]).slice(1)));
    const text = JSON.stringify(rows);
    assert.ok(text.includes('Davi Reis Souza') && text.includes('Cataguases'));
    assert.ok(!text.includes('32999990000') && !text.includes('2000'), 'telefone e nascimento não saem');

    for (const kind of ['courses', 'editions']) {
      const r = await t.call(`/api/exports/${kind}?format=csv`, { token: admin });
      assert.equal(r.status, 200);
      assert.match(String(r.body), /Excel Básico/);
    }
    assert.equal((await t.call('/api/exports/nada', { token: admin })).status, 404);
    assert.equal((await t.call('/api/exports/courses?format=pdf', { token: admin })).status, 422);
    const [audit] = await t.db.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'export.download'");
    assert.ok(audit.n >= 4);
  });
});
