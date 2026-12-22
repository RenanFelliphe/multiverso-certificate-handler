// Signing batches and signed return (M7: B6, B7, T10) through the real
// API on the real schema (PGlite), with in-memory buckets.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { startTestApp, type TestApp } from '../testing/testApp';
import { seedTemplates } from '../templates/seed';
import { checkSignedPdf } from './signedJob';

const LONG_COURSE =
  'Formação Continuada em Inteligência Artificial Generativa Aplicada à Educação Básica, ao Ensino Médio Integrado e à Educação Profissional e Tecnológica dos Institutos Federais';
const LONG_NAME = 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo Bragança Orleans e Silva';

/** Pages with the Certisign marker (what the signature portal appends). */
async function signedVersion(merged: Uint8Array, { protocolPages = 2, order }: { protocolPages?: number; order?: number[] } = {}) {
  const source = await PDFDocument.load(merged);
  const out = await PDFDocument.create();
  const indices = order ?? source.getPageIndices();
  for (const page of await out.copyPages(source, indices)) out.addPage(page);
  const font = await out.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < protocolPages; i++) {
    const page = out.addPage([595, 842]);
    if (i === 0) page.drawText('PROTOCOLO DE ASSINATURA', { x: 50, y: 780, size: 16, font });
    page.drawText(`Folha ${i + 1} do protocolo`, { x: 50, y: 740, size: 10, font });
  }
  return out.save();
}

function pdfForm(bytes: Uint8Array, name = 'lote-assinado.pdf'): FormData {
  const data = new FormData();
  data.append('file', new Blob([Buffer.from(bytes)], { type: 'application/pdf' }), name);
  return data;
}

describe('lotes de assinatura', () => {
  let t: TestApp;
  let admin: string;
  let owner: string;
  let course: { id: string };
  let longCourse: { id: string };
  let edition: { id: string };
  let longEdition: { id: string };
  const certs: Record<string, string> = {};

  const post = async (path: string, json: unknown, token = admin) => t.call(path, { method: 'POST', token, json });

  /** Runs a job to the end through the job routes. */
  async function drive(first: any): Promise<any> {
    let job = first;
    for (let guard = 0; guard < 50 && job.status !== 'done'; guard++) {
      const path = job.nextPart !== null ? `/api/jobs/${job.id}/parts/${job.nextPart}` : `/api/jobs/${job.id}/assemble`;
      const res = await post(path, {});
      assert.equal(res.status, 200, JSON.stringify(res.body));
      job = res.body;
    }
    assert.equal(job.status, 'done');
    return job;
  }

  async function addCertificate(courseId: string, editionId: string, name: string, completion = '2026-11-30') {
    const [student] = await t.db.query<{ id: string }>(
      `insert into public.students (name, name_key, homonym_seq)
       values ($1, $2, (select coalesce(max(homonym_seq), 0) + 1 from public.students where name_key = $2)) returning id`,
      [formatPersonName(name), nameKey(name)]
    );
    const [certificate] = await t.db.query<{ id: string }>(
      `insert into public.certificates (student_id, course_id, edition_id, completion_date)
       values ($1, $2, $3, $4) returning id`,
      [student.id, courseId, editionId, completion]
    );
    return certificate.id;
  }

  const statusOf = async (id: string) =>
    (await t.db.query<{ status: string; registration_number: number | null; signing_batch_id: string | null }>(
      'select status, registration_number, signing_batch_id from public.certificates where id = $1',
      [id]
    ))[0];

  before(async () => {
    t = await startTestApp({ chunk: 2 });
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    owner = t.login(await t.db.createUser({ role: 'owner', name: 'Olga Owner' }), { aal: 'aal2', hasVerifiedFactor: true });
    await seedTemplates(t.db, t.templateStore);
    // created after the seed: linked to the default template automatically
    course = (await post('/api/courses', { name: 'Excel Básico', defaultHours: 8, defaultModality: 'live_online' })).body;
    longCourse = (await post('/api/courses', { name: LONG_COURSE, defaultHours: 120, defaultModality: 'live_online' })).body;
    edition = (await post(`/api/courses/${course.id}/editions`, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30' })).body;
    longEdition = (await post(`/api/courses/${longCourse.id}/editions`, { name: 'Turma 1', startsOn: '2026-11-01', endsOn: '2026-11-30' }))
      .body;
    certs.bruno = await addCertificate(course.id, edition.id, 'bruno alves');
    certs.ana = await addCertificate(course.id, edition.id, 'ANA LIMA');
    certs.carla = await addCertificate(course.id, edition.id, 'carla dias');
    certs.longa = await addCertificate(longCourse.id, longEdition.id, LONG_NAME);
  });
  after(() => t.close());

  it('curso novo já vem com o template padrão; pendentes listados por edição', async () => {
    const detail = await t.call(`/api/courses/${course.id}`, { token: admin });
    assert.equal(detail.body.template?.published, true);
    const res = await t.call('/api/signing-batches/candidates', { token: admin });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.items.length, 4);
    const excel = res.body.editions.find((e: any) => e.id === edition.id);
    assert.equal(excel.count, 3);
    assert.equal(excel.template.version, 1);
    assert.equal(excel.problem, null);
  });

  it('certificado que não cabe bloqueia o lote inteiro e nada é gravado', async () => {
    const res = await post('/api/signing-batches', { certificateIds: [certs.ana, certs.longa] });
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.code, 'batch_blocked');
    assert.equal(res.body.problems.length, 1);
    assert.equal(res.body.problems[0].certificateId, certs.longa);
    assert.match(res.body.problems[0].problem, /não cabe/);
    // rolled back: no batch, no registration number, counters untouched
    assert.equal((await statusOf(certs.ana)).status, 'pending');
    assert.equal((await statusOf(certs.ana)).registration_number, null);
    assert.equal((await t.db.query('select * from public.signing_batches')).length, 0);
    assert.equal((await t.db.query('select * from public.registration_counters')).length, 0);
  });

  it('seleção vazia, grande demais ou com certificado que não está pendente é recusada', async () => {
    assert.equal((await post('/api/signing-batches', { certificateIds: [] })).status, 422);
    assert.equal((await post('/api/signing-batches', { certificateIds: ['x'] })).status, 422);
    const missing = await post('/api/signing-batches', { certificateIds: ['00000000-0000-4000-8000-000000000000'] });
    assert.equal(missing.status, 409);
  });

  let batchId: string;
  let firstNumbers: Record<string, number>;

  it('cria o lote: registro na ordem do PDF, texto congelado, PDF único gerado em partes', async () => {
    const res = await post('/api/signing-batches', { certificateIds: [certs.carla, certs.bruno, certs.ana] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    batchId = res.body.batch.id;
    assert.equal(res.body.batch.number, 1);
    assert.equal(res.body.batch.certificateCount, 3);
    assert.equal(res.body.batch.pageCount, 3);
    assert.equal(res.body.job.kind, 'batch_generate');
    assert.equal(res.body.job.partsTotal, 2); // chunk 2

    // frozen data, in alphabetical order (course, edition, student)
    const rows = await t.db.query<any>(
      `select id, status, batch_page, page_count, printed_name, printed_course, printed_hours::float8 as hours,
              printed_date, printed_variables, registration_number, registration_year, template_version_id
         from public.certificates where signing_batch_id = $1 order by batch_page`,
      [batchId]
    );
    assert.deepEqual(
      rows.map((r) => [r.printed_name, r.batch_page, r.registration_number]),
      [
        ['Ana Lima', 1, 1],
        ['Bruno Alves', 2, 2],
        ['Carla Dias', 3, 3],
      ]
    );
    for (const r of rows) {
      assert.equal(r.status, 'in_signing');
      assert.equal(r.page_count, 1);
      assert.equal(r.printed_course, 'Excel Básico');
      assert.equal(r.hours, 8);
      assert.equal(r.printed_date, '30 de novembro de 2026');
      assert.equal(r.registration_year, 2026);
      assert.ok(r.template_version_id);
      assert.equal(r.printed_variables.nome, r.printed_name);
    }
    firstNumbers = Object.fromEntries(rows.map((r) => [r.id, r.registration_number]));

    // the PDF isn't ready until the job finishes
    assert.equal((await t.call(`/api/signing-batches/${batchId}/merged`, { token: admin })).status, 409);
    // the job can't be canceled through the job routes (owner cancels the batch)
    assert.equal((await post(`/api/jobs/${res.body.job.id}/cancel`, {})).status, 409);
    // another admin may continue it
    const other = t.login(await t.db.createUser({ role: 'admin', name: 'Beto' }));
    const part = await post(`/api/jobs/${res.body.job.id}/parts/0`, {}, other);
    assert.equal(part.status, 200, JSON.stringify(part.body));
    const done = await drive(part.body);
    assert.equal(done.result.pages, 3);

    const merged = t.certificateStore.files.get(`batches/${batchId}/merged.pdf`)!;
    assert.equal((await PDFDocument.load(merged)).getPageCount(), 3);
    const detail = await t.call(`/api/signing-batches/${batchId}`, { token: admin });
    assert.equal(detail.body.pdfReady, true);
    assert.equal(detail.body.mergedSize, merged.length);
    assert.deepEqual(detail.body.courses, [{ name: 'Excel Básico', count: 3 }]);
    assert.equal(detail.body.certificates[0].registrationLabel, '0001/2026');
    assert.equal(detail.body.jobs.generation.status, 'done');
    const link = await t.call(`/api/signing-batches/${batchId}/merged`, { token: admin });
    assert.equal(link.body.fileName, 'lote-1.pdf');

    // the printed text is frozen
    const frozen = await t.db
      .query('update public.certificates set hours_override = 4 where id = $1', [certs.ana])
      .then(() => null, (err: Error) => err);
    assert.match(String(frozen?.message), /já foi para assinatura/);
    const list = await t.call('/api/signing-batches?status=awaiting_signature', { token: admin });
    assert.equal(list.body.items.length, 1);
  });

  it('só o owner cancela; os certificados voltam a pendentes mantendo o número de registro', async () => {
    assert.equal((await post(`/api/signing-batches/${batchId}/cancel`, {})).status, 403);
    const res = await post(`/api/signing-batches/${batchId}/cancel`, { reason: 'faltou um aluno' }, owner);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'canceled');
    assert.equal(res.body.cancelReason, 'faltou um aluno');
    assert.equal(res.body.certificates.length, 0);
    for (const id of [certs.ana, certs.bruno, certs.carla]) {
      const row = await statusOf(id);
      assert.equal(row.status, 'pending');
      assert.equal(row.signing_batch_id, null);
      assert.equal(row.registration_number, firstNumbers[id]);
    }
    assert.equal((await post(`/api/signing-batches/${batchId}/cancel`, {}, owner)).status, 409);
  });

  let signedBatch: string;
  let merged: Uint8Array;

  it('novo lote reaproveita os números de registro', async () => {
    const res = await post('/api/signing-batches', { certificateIds: [certs.ana, certs.bruno, certs.carla] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    signedBatch = res.body.batch.id;
    assert.equal(res.body.batch.number, 2);
    await drive(res.body.job);
    for (const id of [certs.ana, certs.bruno, certs.carla]) {
      assert.equal((await statusOf(id)).registration_number, firstNumbers[id]);
    }
    merged = t.certificateStore.files.get(`batches/${signedBatch}/merged.pdf`)!;
  });

  it('retorno assinado com páginas fora de ordem ou sem protocolo é recusado sem gravar nada', async () => {
    const swapped = await signedVersion(merged, { order: [1, 0, 2] });
    const res = await t.call(`/api/signing-batches/${signedBatch}/signed`, { method: 'POST', token: admin, body: pdfForm(swapped) });
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.equal(res.body.code, 'signed_mismatch');
    assert.deepEqual(
      res.body.problems.map((p: any) => p.page),
      [1, 2]
    );

    const unsigned = await t.call(`/api/signing-batches/${signedBatch}/signed`, { method: 'POST', token: admin, body: pdfForm(merged) });
    assert.equal(unsigned.status, 422);
    assert.match(unsigned.body.error, /faltam as páginas finais do Certisign/);

    const noProtocol = await signedVersion(merged, { protocolPages: 0 });
    const extra = await PDFDocument.load(noProtocol);
    extra.addPage();
    const res2 = await t.call(`/api/signing-batches/${signedBatch}/signed`, {
      method: 'POST',
      token: admin,
      body: pdfForm(await extra.save()),
    });
    assert.equal(res2.status, 422);
    assert.match(res2.body.error, /PROTOCOLO DE ASSINATURA/);
    assert.equal([...t.certificateStore.files.keys()].filter((k) => k.startsWith('signed/')).length, 0);
    assert.equal((await statusOf(certs.ana)).status, 'in_signing');
  });

  it('retorno assinado: cada certificado + todas as páginas do Certisign; lote e certificados assinados', async () => {
    const signed = await signedVersion(merged, { protocolPages: 2 });
    const res = await t.call(`/api/signing-batches/${signedBatch}/signed`, { method: 'POST', token: admin, body: pdfForm(signed) });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.kind, 'signed_return');
    // a second upload while it runs is refused
    const again = await t.call(`/api/signing-batches/${signedBatch}/signed`, { method: 'POST', token: admin, body: pdfForm(signed) });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'signed_return_running');

    const done = await drive(res.body);
    assert.equal(done.result.certificates, 3);
    assert.equal(done.result.certisignPages, 2);

    for (const id of [certs.ana, certs.bruno, certs.carla]) {
      const file = t.certificateStore.files.get(`signed/${id}.pdf`);
      assert.ok(file, `signed/${id}.pdf`);
      assert.equal((await PDFDocument.load(file)).getPageCount(), 3); // certificate + 2 protocol pages
      assert.equal((await statusOf(id)).status, 'signed');
    }
    assert.ok(t.certificateStore.files.has(`batches/${signedBatch}/signed-source.pdf`));
    const detail = await t.call(`/api/signing-batches/${signedBatch}`, { token: admin });
    assert.equal(detail.body.status, 'signed');
    assert.ok(detail.body.signedAt);
    assert.ok(detail.body.certificates.every((c: any) => c.signed));
    const link = await t.call(`/api/signing-batches/${signedBatch}/certificates/${certs.ana}/signed`, { token: admin });
    assert.equal(link.body.fileName, 'Ana Lima-Excel Básico.pdf');

    // signed: no second return, no cancel
    const late = await t.call(`/api/signing-batches/${signedBatch}/signed`, { method: 'POST', token: admin, body: pdfForm(signed) });
    assert.equal(late.status, 409);
    assert.equal((await post(`/api/signing-batches/${signedBatch}/cancel`, {}, owner)).status, 409);
    const audit = await t.db.query<{ action: string }>(
      `select action from public.audit_log where entity = 'signing_batch' and entity_id = $1 order by created_at`,
      [signedBatch]
    );
    assert.deepEqual(
      audit.map((a) => a.action),
      ['signing_batch.create', 'signing_batch.pdf_generated', 'signing_batch.signed']
    );
  });

  it('falha definitiva na geração cancela o lote automaticamente', async () => {
    const id = await addCertificate(course.id, edition.id, 'davi souza');
    const res = await post('/api/signing-batches', { certificateIds: [id] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const put = t.store.put;
    t.store.put = async () => {
      throw new Error('Storage fora do ar');
    };
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        assert.equal((await post(`/api/jobs/${res.body.job.id}/parts/0`, {})).status, 500);
      }
    } finally {
      t.store.put = put;
    }
    const job = await t.call(`/api/jobs/${res.body.job.id}`, { token: admin });
    assert.equal(job.body.status, 'failed');
    assert.equal((await post(`/api/jobs/${res.body.job.id}/retry`, {})).status, 409);
    const detail = await t.call(`/api/signing-batches/${res.body.batch.id}`, { token: admin });
    assert.equal(detail.body.status, 'canceled');
    assert.match(detail.body.cancelReason, /falha ao gerar o PDF/);
    assert.equal((await statusOf(id)).status, 'pending');
  });
});

describe('conferência do PDF assinado', () => {
  const map = [
    { id: 'a', batchPage: 1, pageCount: 2, printedName: 'Ana Lima' },
    { id: 'b', batchPage: 3, pageCount: 1, printedName: 'Bruno D’Ávila' },
  ];
  const certificatePages = ['Certificamos que ANA LIMA concluiu', 'verso da Ana', 'Certificamos que BrunoD\'Avila concluiu'];

  it('páginas finais do Certisign de tamanho variável (1, 2 ou 3)', () => {
    for (const n of [1, 2, 3]) {
      const texts = [...certificatePages, 'PROTOCOLO DE ASSINATURA ...', ...Array(n - 1).fill('')];
      const { tail, problems } = checkSignedPdf(texts, map);
      assert.deepEqual(problems, []);
      assert.deepEqual(tail, { from: 4, to: 3 + n });
    }
  });

  it('protocolo fora do lugar, nome trocado e PDF sem as páginas finais', () => {
    const shifted = checkSignedPdf([...certificatePages, 'página extra', 'Protocolo de Assinatura'], map);
    assert.match(shifted.problems[0].message, /começa na página 5/);
    const wrongName = checkSignedPdf(['Certificamos que Carla Dias', 'verso', certificatePages[2], 'PROTOCOLO DE ASSINATURA'], map);
    assert.deepEqual(
      wrongName.problems.map((p) => p.page),
      [1]
    );
    assert.match(checkSignedPdf(certificatePages, map).problems[0].message, /faltam as páginas finais/);
    assert.match(checkSignedPdf(certificatePages.slice(0, 2), map).problems[0].message, /é o PDF deste lote/);
  });
});
