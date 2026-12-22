// Analysis (M11: C9, C10, C11) through the real API on the real schema
// (PGlite): course and student dashboards with filters, the start screen's
// pending items, the edition report (PDF) and the time with a simulated
// volume (20 thousand certificates).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { seedTemplates } from '../templates/seed';
import { startTestApp, type TestApp } from '../testing/testApp';

const YEAR = 'from=2026-01-01&to=2026-12-31';

describe('análise (M11)', () => {
  let t: TestApp;
  let admin: string;
  let adminId: string;
  let owner: string;
  let versionId: string;
  const ids: Record<string, string> = {};

  const post = (path: string, json: unknown, token = admin) => t.call(path, { method: 'POST', token, json });

  async function student(name: string, extra: Record<string, string | null> = {}): Promise<string> {
    const [{ id }] = await t.db.query<{ id: string }>(
      `insert into public.students (name, name_key, city, state, gender, education_level, birth_date)
       values ($1, $2, $3, $4, $5::public.gender, $6::public.education_level, $7::date) returning id`,
      [
        formatPersonName(name),
        nameKey(name),
        extra.city ?? null,
        extra.state ?? null,
        extra.gender ?? null,
        extra.education ?? null,
        extra.birth ?? null,
      ]
    );
    return id;
  }

  async function certificate(studentId: string, edition: string, completion: string): Promise<string> {
    const [{ id }] = await t.db.query<{ id: string }>(
      `insert into public.certificates (student_id, course_id, edition_id, completion_date)
       select $1, e.course_id, e.id, $3::date from public.editions e where e.id = $2 returning id`,
      [studentId, edition, completion]
    );
    return id;
  }

  /** Puts the certificate in a batch of its own (and signs it), as the M7 flow would. */
  async function inBatch(id: string, { sign = false } = {}): Promise<string> {
    const [batch] = await t.db.query<{ id: string }>(
      `insert into public.signing_batches (certificate_count, page_count) values (1, 1) returning id`
    );
    await t.db.query(
      `update public.certificates c
          set status = 'in_signing', signing_batch_id = $2, batch_page = 1, page_count = 1, template_version_id = $3,
              printed_name = s.name, printed_course = co.name, printed_hours = co.default_hours,
              printed_date = '20 de novembro de 2026', registration_year = 2026,
              registration_number = public.next_registration_number(c.course_id, 2026::smallint)
         from public.students s, public.courses co
        where c.id = $1 and s.id = c.student_id and co.id = c.course_id`,
      [id, batch.id, versionId]
    );
    if (sign) {
      await t.db.query(
        `update public.certificates set status = 'signed', signed_path = 'signed/' || id || '.pdf', signed_at = now() where id = $1`,
        [id]
      );
      await t.db.query(
        `update public.signing_batches set status = 'signed', signed_source_path = 'x.pdf', signed_at = now() where id = $1`,
        [batch.id]
      );
    }
    return batch.id;
  }

  before(async () => {
    t = await startTestApp();
    adminId = await t.db.createUser({ role: 'admin', name: 'Ana Admin' });
    admin = t.login(adminId);
    owner = t.login(await t.db.createUser({ role: 'owner', name: 'Olga Owner' }), { aal: 'aal2', hasVerifiedFactor: true });
    await seedTemplates(t.db, t.templateStore);
    [{ id: versionId }] = await t.db.query<{ id: string }>('select id from public.template_versions limit 1');

    ids.ibm = (await post('/api/lists/sources', { name: 'IBM SkillsBuild' }, owner)).body.id;
    ids.ia = (await post('/api/lists/areas', { name: 'Inteligência Artificial' }, owner)).body.id;
    const ia = await post('/api/courses', {
      name: 'Fluência em IA',
      defaultHours: 8,
      defaultModality: 'live_online',
      annualGoal: 10,
      sourceId: ids.ibm,
      areaId: ids.ia,
      level: 'introductory',
    });
    assert.equal(ia.status, 201, JSON.stringify(ia.body));
    ids.ia_course = ia.body.id;
    ids.excel = (await post('/api/courses', { name: 'Excel Básico', defaultHours: 4, defaultModality: 'live_online' })).body.id;

    const edition = async (course: string, json: Record<string, unknown>) => {
      const res = await post(`/api/courses/${course}/editions`, json);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.id as string;
    };
    ids.nov = await edition(ids.ia_course, {
      name: 'Turma Nov/2026',
      startsOn: '2026-11-01',
      endsOn: '2026-11-30',
      modality: 'in_person',
      city: 'Cataguases',
      instructors: 'Renan',
      enrolledCount: 4,
      goal: 3,
    });
    ids.mar = await edition(ids.ia_course, { name: 'Turma Mar/2026', startsOn: '2026-03-01', endsOn: '2026-03-31' });
    ids.old = await edition(ids.ia_course, { name: 'Turma 2025', startsOn: '2025-06-01', endsOn: '2025-06-30' });
    ids.excel1 = await edition(ids.excel, { name: 'Turma 1', startsOn: '2026-11-01', endsOn: '2026-11-30' });

    // Cláudia: 2 courses, 2 signed (16 h), 1 pending; female, superior, MG, 26 years old.
    ids.claudia = await student('cláudia cristina da silva', {
      city: 'Cataguases',
      state: 'MG',
      gender: 'female',
      education: 'higher',
      birth: '2000-05-01',
    });
    await inBatch(await certificate(ids.claudia, ids.nov, '2026-11-20'), { sign: true });
    await inBatch(await certificate(ids.claudia, ids.mar, '2026-03-20'), { sign: true });
    ids.claudiaPending = await certificate(ids.claudia, ids.excel1, '2026-11-25');
    // Bruno: in signing; no city or birth date.
    ids.bruno = await student('bruno alves', { gender: 'male' });
    ids.brunoBatch = await inBatch(await certificate(ids.bruno, ids.nov, '2026-11-20'));
    // Fábio: first certificate in 2025 (not new in 2026), pending in 2026.
    ids.fabio = await student('fábio nunes');
    await certificate(ids.fabio, ids.old, '2025-06-20');
    await certificate(ids.fabio, ids.nov, '2026-11-20');
    // Eva: only a canceled certificate.
    const eva = await student('eva lima');
    const evaCert = await certificate(eva, ids.nov, '2026-11-20');
    await t.db.query(`update public.certificates set status = 'canceled', canceled_at = now() where id = $1`, [evaCert]);
    // Davi: deleted — counts nowhere.
    const davi = await student('davi souza', { gender: 'male', state: 'RJ' });
    await certificate(davi, ids.nov, '2026-11-20');
    await t.db.query('update public.students set deleted_at = now() where id = $1', [davi]);
  });
  after(() => t.close());

  // -------------------------------------------------------------------
  describe('dashboard de cursos', () => {
    it('totais, status, horas, taxa de conclusão e meta', async () => {
      const res = await t.call(`/api/dashboards/courses?${YEAR}`, { token: admin });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const d = res.body;
      assert.equal(d.totals.certificates, 5);
      assert.equal(d.totals.students, 3, 'aluno excluído e quem só tem cancelado não contam');
      assert.deepEqual(d.totals.byStatus, { pending: 2, inSigning: 1, signed: 2, canceled: 1 });
      assert.equal(d.totals.signedHours, 16);
      assert.equal(d.totals.courses, 2);
      assert.equal(d.totals.editions, 3);
      assert.ok(d.totals.daysToSign !== null);

      // only Turma Nov informs enrolled: 3 concluintes ÷ 4
      assert.deepEqual(d.completionRate, { rate: 0.75, concluintes: 3, enrolled: 4, editions: 1 });
      const nov = d.byEdition.find((e: { id: string }) => e.id === ids.nov);
      assert.equal(nov.completionRate, 0.75);
      assert.equal(nov.goal, 3);
      const mar = d.byEdition.find((e: { id: string }) => e.id === ids.mar);
      assert.equal(mar.completionRate, null, 'sem inscritos = sem dados, nunca 0%');

      assert.equal(d.goalYear, 2026);
      const ia = d.byCourse.find((c: { id: string }) => c.id === ids.ia_course);
      assert.deepEqual(
        { concluintes: ia.concluintes, signed: ia.signed, annualGoal: ia.annualGoal, goalDone: ia.goalDone, students: ia.students },
        { concluintes: 4, signed: 2, annualGoal: 10, goalDone: 4, students: 3 }
      );

      assert.deepEqual(
        d.byMonth.map((m: { month: string; concluintes: number }) => [m.month, m.concluintes]).filter(([, c]: [string, number]) => c > 0),
        [['2026-03', 1], ['2026-11', 4]]
      );
      assert.equal(d.byMonth.reduce((s: number, m: { signed: number }) => s + m.signed, 0), 2);
    });

    it('distribuição com "não informado"', async () => {
      const { body: d } = await t.call(`/api/dashboards/courses?${YEAR}`, { token: admin });
      assert.deepEqual(
        d.distribution.source.map((b: { key: string | null; label: string | null; count: number }) => [b.label, b.count]),
        [['IBM SkillsBuild', 4], [null, 1]]
      );
      assert.deepEqual(
        d.distribution.modality.map((b: { key: string; count: number }) => [b.key, b.count]),
        [['in_person', 3], ['live_online', 2]]
      );
      assert.deepEqual(
        d.distribution.city.map((b: { key: string | null; count: number }) => [b.key, b.count]),
        [['Cataguases', 3], [null, 2]]
      );
      assert.deepEqual(d.distribution.level.map((b: { key: string | null; count: number }) => [b.key, b.count]), [['introductory', 4], [null, 1]]);
    });

    it('filtros: período, curso, edição, atributos, modalidade', async () => {
      const total = async (q: string) => (await t.call(`/api/dashboards/courses?${q}`, { token: admin })).body.totals.certificates;
      assert.equal(await total(`${YEAR}&course=${ids.ia_course}`), 4);
      assert.equal(await total(`${YEAR}&edition=${ids.nov}`), 3);
      assert.equal(await total(`${YEAR}&modality=in_person`), 3);
      assert.equal(await total(`${YEAR}&source=${ids.ibm}`), 4);
      assert.equal(await total(`${YEAR}&area=${ids.ia}&level=introductory`), 4);
      assert.equal(await total('from=2026-11-01&to=2026-11-30'), 4);
      assert.equal(await total('from=&to='), 6, 'sem período: inclui 2025');

      const bad = await t.call('/api/dashboards/courses?course=nao-e-id', { token: admin });
      assert.equal(bad.status, 422);
      const backwards = await t.call('/api/dashboards/courses?from=2026-12-01&to=2026-01-01', { token: admin });
      assert.equal(backwards.status, 422);
      const noLogin = await t.call('/api/dashboards/courses');
      assert.equal(noLogin.status, 401);
    });
  });

  // -------------------------------------------------------------------
  describe('dashboard de alunos', () => {
    it('totais, novos por mês, mais de um curso, pendentes', async () => {
      const res = await t.call(`/api/dashboards/students?${YEAR}`, { token: admin });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const d = res.body;
      assert.deepEqual(d.totals, { students: 3, newStudents: 2, multiCourse: 1, withPending: 3 });
      assert.deepEqual(d.newByMonth, [
        { month: '2026-03', students: 1 },
        { month: '2026-11', students: 1 },
      ]);
      assert.deepEqual(d.topHours, [{ id: ids.claudia, name: 'Cláudia Cristina da Silva', hours: 16, certificates: 2 }]);
      assert.equal(d.topCourses[0].id, ids.ia_course);
      assert.equal(d.topCourses[0].students, 3);
    });

    it('cidade/UF, faixa etária, gênero e escolaridade (não informado por último)', async () => {
      const { body: d } = await t.call(`/api/dashboards/students?${YEAR}`, { token: admin });
      const pairs = (rows: { key: string | null; count: number }[]) => rows.map((b) => [b.key, b.count]);
      assert.deepEqual(pairs(d.state), [['MG', 1], [null, 2]]);
      assert.deepEqual(pairs(d.city), [['Cataguases / MG', 1], [null, 2]]);
      assert.deepEqual(pairs(d.ageBand), [['25_34', 1], [null, 2]]);
      assert.deepEqual(pairs(d.gender), [['female', 1], ['male', 1], [null, 1]]);
      assert.deepEqual(pairs(d.education), [['higher', 1], [null, 2]]);
      assert.ok(!JSON.stringify(d).includes('2000-05-01'), 'nascimento não sai, só a faixa');
    });

    it('filtro por curso', async () => {
      const { body: d } = await t.call(`/api/dashboards/students?${YEAR}&course=${ids.excel}`, { token: admin });
      assert.deepEqual(d.totals, { students: 1, newStudents: 1, multiCourse: 0, withPending: 1 });
    });
  });

  // -------------------------------------------------------------------
  describe('tela inicial', () => {
    before(async () => {
      await t.db.query(`update public.signing_batches set created_at = now() - interval '10 days' where id = $1`, [ids.brunoBatch]);
      await t.db.query(
        `insert into public.imports (file_name, imported_by, total_rows, accepted_rows, rejected_rows, created_at, selection)
         values ('turma-nov.csv', $1, 10, 8, 2, now() - interval '1 day', '{}'),
                ('limpa.csv', $1, 5, 5, 0, now(), '{"manual": []}'),
                ('manual.xlsx', $1, 5, 5, 0, now(), '{"manual": [{"line": 3}]}'),
                ('antiga.csv', $1, 5, 3, 2, now() - interval '40 days', '{}')`,
        [adminId]
      );
      await post(`/api/editions/${ids.mar}/close`, {});
    });

    it('lotes atrasados, pendentes por edição, importações com problemas e edições para encerrar', async () => {
      const res = await t.call('/api/home', { token: admin });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const h = res.body;
      assert.equal(h.staleBatchDays, 7);
      assert.equal(h.staleBatches.total, 1);
      assert.equal(h.staleBatches.items[0].id, ids.brunoBatch);
      assert.ok(h.staleBatches.items[0].days >= 10);
      assert.equal(h.awaitingBatches, 0);

      assert.equal(h.pending.total, 3, 'pendente de aluno excluído não aparece');
      assert.equal(h.pending.editions, 3);
      assert.deepEqual(h.pending.items.map((p: { editionId: string }) => p.editionId).sort(), [ids.nov, ids.excel1, ids.old].sort());
      assert.equal(h.pending.items[0].editionId, ids.excel1, 'a pendência mais antiga primeiro');

      assert.deepEqual(
        h.imports.items.map((i: { fileName: string }) => i.fileName),
        ['manual.xlsx', 'turma-nov.csv']
      );
      assert.equal(h.imports.items[1].notReceived, 2);
      assert.equal(h.imports.items[0].manual, 1);
      assert.equal(h.imports.items[1].importedBy, 'Ana Admin');

      const toClose = h.editionsToClose.items.map((e: { id: string }) => e.id);
      assert.ok(toClose.includes(ids.old));
      assert.ok(!toClose.includes(ids.mar), 'edição encerrada não aparece');
      const old = h.editionsToClose.items.find((e: { id: string }) => e.id === ids.old);
      assert.equal(old.courseName, 'Fluência em IA');
    });
  });

  // -------------------------------------------------------------------
  describe('relatório da edição', () => {
    const download = async (editionId: string) => {
      const res = await fetch(`${t.url}/api/editions/${editionId}/report`, { headers: { Authorization: `Bearer ${admin}` } });
      return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
    };
    const textOf = async (bytes: Uint8Array) => {
      const parser = new PDFParse({ data: bytes });
      const result = await parser.getText();
      await parser.destroy();
      return result.text;
    };

    it('capa com dados e indicadores, tabela dos alunos (sem cancelados)', async () => {
      const { res, bytes } = await download(ids.nov);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/pdf');
      assert.match(res.headers.get('content-disposition') ?? '', /relatorio-fluencia-em-ia-turma-nov-2026\.pdf/);
      const text = await textOf(bytes);
      for (const expected of ['RELATÓRIO DA EDIÇÃO', 'Fluência em IA', 'Turma Nov/2026', '01/11/2026 a 30/11/2026', 'Presencial', 'Cataguases', 'Renan', 'IBM SkillsBuild', '75%', 'Cláudia Cristina da Silva', 'Bruno Alves', 'Fábio Nunes', 'Aguard. assinatura', 'Ana Admin']) {
        assert.ok(text.includes(expected), `falta "${expected}" em:\n${text}`);
      }
      assert.ok(!text.includes('…'), `nenhuma célula cortada:\n${text}`);
      assert.match(text, /\d{4}\/2026/, 'número de registro');
      assert.ok(!text.includes('Eva Lima'), 'cancelado não entra');
      assert.ok(!text.includes('Davi Souza'), 'aluno excluído não entra');
      const [{ count }] = await t.db.query<{ count: number }>(
        `select count(*)::int as count from public.audit_log where action = 'edition.report' and entity_id = $1`,
        [ids.nov]
      );
      assert.equal(count, 1);
    });

    it('quebra de página com o cabeçalho repetido; edição vazia; edição inexistente', async () => {
      const big = (await post(`/api/courses/${ids.excel}/editions`, { name: 'Turma Grande', startsOn: '2026-09-01', endsOn: '2026-09-30' })).body.id;
      for (let i = 1; i <= 60; i++) await certificate(await student(`aluno ${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10)]}`), big, '2026-09-30');
      const { bytes } = await download(big);
      const doc = await PDFDocument.load(bytes);
      assert.equal(doc.getPageCount(), 3, 'capa + 2 páginas de tabela');
      const text = await textOf(bytes);
      assert.equal(text.split('Excel Básico · Turma Grande').length - 1, 2, 'cabeçalho em cada página da tabela');
      assert.ok(text.includes('Página 3 de 3'));

      const empty = (await post(`/api/courses/${ids.excel}/editions`, { name: 'Turma Vazia', startsOn: '2026-09-01', endsOn: '2026-09-30' })).body.id;
      const e = await download(empty);
      assert.equal((await PDFDocument.load(e.bytes)).getPageCount(), 1);
      assert.ok((await textOf(e.bytes)).includes('Nenhum certificado nesta edição.'));

      const missing = await t.call('/api/editions/00000000-0000-4000-8000-000000000000/report', { token: admin });
      assert.equal(missing.status, 404);
    });
  });
});

// ---------------------------------------------------------------------
describe('análise com volume simulado', () => {
  let t: TestApp;
  let admin: string;

  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    const [{ id: course }] = await t.db.query<{ id: string }>(
      `insert into public.courses (name, name_key, default_hours) values ('Curso Volume', 'curso volume', 8) returning id`
    );
    await t.db.query(
      `insert into public.editions (course_id, name, starts_on, ends_on, modality, enrolled_count)
       select $1, 'Turma ' || n, make_date(2026, n, 1), make_date(2026, n, 28), 'live_online', 2500
         from generate_series(1, 10) n`,
      [course]
    );
    await t.db.query(
      `insert into public.students (name, name_key, city, state, gender, birth_date)
       select 'Aluno ' || n, 'aluno ' || n,
              (array['Cataguases', 'Leopoldina', 'Muriaé', 'Ubá', null])[1 + n % 5],
              (array['MG', 'RJ', null])[1 + n % 3],
              (array['female', 'male', null])[1 + n % 3]::public.gender,
              case when n % 4 = 0 then null else make_date(1960 + n % 45, 1 + n % 12, 1) end
         from generate_series(1, 2000) n`
    );
    await t.db.query(
      `insert into public.certificates (student_id, course_id, edition_id, completion_date, status, canceled_at)
       select s.id, e.course_id, e.id, e.ends_on,
              case when random() < 0.05 then 'canceled' else 'pending' end::public.certificate_status,
              now()
         from public.students s cross join public.editions e`
    );
    await t.db.query(`update public.certificates set canceled_at = null where status <> 'canceled'`);
  });
  after(() => t.close());

  it('20 mil certificados: os dois dashboards e a tela inicial respondem', async () => {
    const [{ count }] = await t.db.query<{ count: number }>('select count(*)::int as count from public.certificates');
    assert.equal(count, 20_000);
    for (const path of [`/api/dashboards/courses?${YEAR}`, `/api/dashboards/students?${YEAR}`, '/api/home']) {
      const start = performance.now();
      const res = await t.call(path, { token: admin });
      const ms = Math.round(performance.now() - start);
      console.log(`  ${path}: ${ms} ms (PGlite em memória)`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.ok(ms < 15_000, `${path} levou ${ms} ms`);
    }
    const { body } = await t.call(`/api/dashboards/students?${YEAR}`, { token: admin });
    assert.equal(body.totals.students, 2000);
  });
});
