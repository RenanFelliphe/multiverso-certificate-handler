// Consultation (M8: B8, C4–C7, A§2) through the real API on the real
// schema (PGlite): certificate list and actions, course indicators,
// student timeline, global search, merge and reversible deletion.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { seedTemplates } from '../templates/seed';
import { startTestApp, type TestApp } from '../testing/testApp';

describe('consulta', () => {
  let t: TestApp;
  let admin: string;
  let owner: string;
  let course: { id: string };
  let other: { id: string };
  let nov: { id: string };
  let out: { id: string };
  let otherEdition: { id: string };
  let versionId: string;

  const post = (path: string, json: unknown, token = admin) => t.call(path, { method: 'POST', token, json });

  async function student(name: string, extra: { email?: string; city?: string } = {}): Promise<string> {
    const [{ id }] = await t.db.query<{ id: string }>(
      `insert into public.students (name, name_key, email, city, homonym_seq)
       values ($1, $2, $3, $4, (select coalesce(max(homonym_seq), 0) + 1 from public.students where name_key = $2)) returning id`,
      [formatPersonName(name), nameKey(name), extra.email ?? null, extra.city ?? null]
    );
    return id;
  }

  async function certificate(studentId: string, courseId: string, editionId: string, completion = '2026-11-20'): Promise<string> {
    const [{ id }] = await t.db.query<{ id: string }>(
      `insert into public.certificates (student_id, course_id, edition_id, completion_date)
       values ($1, $2, $3, $4) returning id`,
      [studentId, courseId, editionId, completion]
    );
    return id;
  }

  /** Puts the certificate in a batch (and signs it), as the M7 flow would. */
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
      t.certificateStore.files.set(`signed/${id}.pdf`, new Uint8Array([1, 2, 3]));
    }
    return batch.id;
  }

  const status = async (id: string) =>
    (await t.db.query<{ status: string }>('select status from public.certificates where id = $1', [id]))[0]?.status;

  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    owner = t.login(await t.db.createUser({ role: 'owner', name: 'Olga Owner' }), { aal: 'aal2', hasVerifiedFactor: true });
    await seedTemplates(t.db, t.templateStore);
    [{ id: versionId }] = await t.db.query<{ id: string }>('select id from public.template_versions limit 1');
    course = (await post('/api/courses', { name: 'Fluência em IA', defaultHours: 8, defaultModality: 'live_online', annualGoal: 400 })).body;
    other = (await post('/api/courses', { name: 'Excel Básico', defaultHours: 4, defaultModality: 'live_online' })).body;
    nov = (await post(`/api/courses/${course.id}/editions`, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30', enrolledCount: 4, goal: 3 })).body;
    out = (await post(`/api/courses/${course.id}/editions`, { name: 'Turma Out/2026', startsOn: '2026-10-01', endsOn: '2026-10-31' })).body;
    otherEdition = (await post(`/api/courses/${other.id}/editions`, { name: 'Turma 1', startsOn: '2026-11-01', endsOn: '2026-11-30' })).body;
  });
  after(() => t.close());

  // -------------------------------------------------------------------
  describe('certificados', () => {
    let claudia: string;
    let pending: string;
    let signed: string;
    let signing: string;

    before(async () => {
      claudia = await student('cláudia cristina da silva', { email: 'claudia@exemplo.com' });
      pending = await certificate(claudia, course.id, nov.id);
      signed = await certificate(claudia, course.id, out.id, '2026-10-20');
      await inBatch(signed, { sign: true });
      signing = await certificate(await student('bruno alves'), course.id, nov.id);
      await inBatch(signing);
    });

    it('lista com filtros e totais por status', async () => {
      const all = await t.call(`/api/certificates?course=${course.id}`, { token: admin });
      assert.equal(all.status, 200, JSON.stringify(all.body));
      assert.equal(all.body.total, 3);
      assert.deepEqual(all.body.byStatus, { pending: 1, in_signing: 1, signed: 1, canceled: 0 });

      const onlySigned = await t.call(`/api/certificates?course=${course.id}&status=signed`, { token: admin });
      assert.equal(onlySigned.body.total, 1);
      assert.equal(onlySigned.body.items[0].id, signed);
      assert.equal(onlySigned.body.byStatus.pending, 1, 'os totais ignoram o filtro de status');
      assert.ok(onlySigned.body.items[0].registrationLabel.endsWith('/2026'));
      assert.ok(onlySigned.body.items[0].batch.number >= 1);

      const byName = await t.call('/api/certificates?q=CLAUDIA', { token: admin });
      assert.equal(byName.body.total, 2);
      const [{ verification_code: code }] = await t.db.query<{ verification_code: string }>(
        'select verification_code from public.certificates where id = $1',
        [pending]
      );
      const byCode = await t.call(`/api/certificates?q=${code.replace('-', '').toLowerCase()}`, { token: admin });
      assert.equal(byCode.body.items[0].id, pending);

      const period = await t.call(`/api/certificates?course=${course.id}&from=2026-11-01&to=2026-11-30`, { token: admin });
      assert.equal(period.body.total, 2);
      const bad = await t.call('/api/certificates?edition=nao-e-id', { token: admin });
      assert.equal(bad.body.total, 0);
    });

    it('corrige pendente (carga e data); assinado não muda', async () => {
      const res = await t.call(`/api/certificates/${pending}`, {
        method: 'PATCH',
        token: admin,
        json: { hoursOverride: '6,5', completionDate: '2026-11-25' },
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.hours, 6.5);
      assert.equal(res.body.hoursOverride, 6.5);
      assert.equal(res.body.completionDate, '2026-11-25');
      // the course default again = no override
      const back = await t.call(`/api/certificates/${pending}`, { method: 'PATCH', token: admin, json: { hoursOverride: 8 } });
      assert.equal(back.body.hoursOverride, null);
      assert.ok(back.body.history.some((e: any) => e.action === 'certificate.update'));

      const future = await t.call(`/api/certificates/${pending}`, { method: 'PATCH', token: admin, json: { completionDate: '2999-01-01' } });
      assert.equal(future.status, 422);
      const frozen = await t.call(`/api/certificates/${signed}`, { method: 'PATCH', token: owner, json: { hoursOverride: 2 } });
      assert.equal(frozen.status, 409);
      assert.equal(frozen.body.code, 'not_pending');
    });

    it('detalhe traz dados congelados e histórico do lote', async () => {
      const res = await t.call(`/api/certificates/${signed}`, { token: admin });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.printed.name, 'Cláudia Cristina da Silva');
      assert.equal(res.body.templateVersion.version, 1);
      assert.equal(res.body.signed, true);
      const actions = res.body.history.map((e: any) => e.action);
      assert.ok(actions.includes('batch') && actions.includes('signed') && actions.includes('create'), actions.join());
    });

    it('baixa só o assinado', async () => {
      const ok = await t.call(`/api/certificates/${signed}/download`, { token: admin });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.match(ok.body.url, /signed\//);
      assert.equal(ok.body.fileName, 'Cláudia Cristina da Silva-Fluência em IA.pdf');
      assert.equal((await t.call(`/api/certificates/${pending}/download`, { token: admin })).status, 409);
    });

    it('cancelar: motivo obrigatório; em lote nunca; assinado só owner', async () => {
      assert.equal((await post(`/api/certificates/${pending}/cancel`, {})).status, 422);
      const inBatchRes = await post(`/api/certificates/${signing}/cancel`, { reason: 'duplicado' });
      assert.equal(inBatchRes.status, 409);
      assert.equal(inBatchRes.body.code, 'in_signing');
      const adminSigned = await post(`/api/certificates/${signed}/cancel`, { reason: 'erro no nome' });
      assert.equal(adminSigned.status, 403);
      const ownerNoMfa = t.login((await t.db.query<{ id: string }>("select id from public.profiles where role = 'owner'"))[0].id, {
        hasVerifiedFactor: true,
      });
      assert.equal((await post(`/api/certificates/${signed}/cancel`, { reason: 'erro no nome' }, ownerNoMfa)).body.code, 'mfa_required');
      assert.equal(await status(signed), 'signed');
    });

    let copy: string;

    it('segunda via de assinado (owner): cancela e cria outro na mesma edição', async () => {
      assert.equal((await post(`/api/certificates/${signed}/reissue`, { reason: 'nome com erro' })).status, 403);
      const res = await post(`/api/certificates/${signed}/reissue`, { reason: 'nome com erro' }, owner);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      copy = res.body.id;
      assert.notEqual(copy, signed);
      assert.equal(res.body.status, 'pending');
      assert.equal(res.body.editionId, out.id);
      assert.equal(res.body.completionDate, '2026-10-20');
      assert.equal(res.body.replacesId, signed);
      assert.equal(res.body.registrationLabel, null);
      assert.ok(res.body.history.some((e: any) => e.label === 'Emitido como segunda via' && e.link.id === signed));

      const old = await t.call(`/api/certificates/${signed}`, { token: admin });
      assert.equal(old.body.status, 'canceled');
      assert.equal(old.body.replacedById, copy);
      assert.match(old.body.cancel.reason, /Segunda via: nome com erro/);
      assert.equal((await t.call(`/api/certificates/${signed}/download`, { token: admin })).status, 409);
      assert.equal((await post(`/api/certificates/${signed}/reissue`, { reason: 'de novo' }, owner)).body.code, 'already_canceled');
    });

    it('admin cancela pendente', async () => {
      const res = await post(`/api/certificates/${copy}/cancel`, { reason: 'aluno desistiu' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.status, 'canceled');
      assert.equal(res.body.cancel.by, 'Ana Admin');
    });

    it('linha do tempo do aluno junta lote, assinatura, segunda via e edições de dados', async () => {
      await t.call(`/api/students/${claudia}`, { method: 'PATCH', token: admin, json: { city: 'cataguases' } });
      const res = await t.call(`/api/students/${claudia}/timeline`, { token: admin });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const labels = res.body.items.map((e: any) => e.label);
      for (const expected of ['Dados corrigidos', 'Cancelado', 'Emitido como segunda via', 'Substituído por segunda via', 'Criado']) {
        assert.ok(labels.includes(expected), `${expected} em ${labels.join(' | ')}`);
      }
      assert.ok(labels.some((l: string) => /^Assinado \(lote #\d+\)$/.test(l)));
      const dates = res.body.items.map((e: any) => e.at);
      assert.deepEqual(dates, [...dates].sort().reverse(), 'mais recente primeiro');
    });
  });

  // -------------------------------------------------------------------
  describe('página do curso', () => {
    it('indicadores do curso e por edição', async () => {
      const res = await t.call(`/api/courses/${course.id}`, { token: admin });
      assert.equal(res.status, 200);
      const ind = res.body.indicators;
      // pending (Cláudia, Nov), in_signing (Bruno, Nov); the signed one and its copy are canceled
      assert.equal(ind.certificates, 2);
      assert.equal(ind.students, 2);
      assert.deepEqual(ind.byStatus, { pending: 1, inSigning: 1, signed: 0, canceled: 2 });
      assert.equal(ind.annualGoal, 400);
      assert.equal(ind.year, new Date().getFullYear());

      const editions = await t.call(`/api/courses/${course.id}/editions`, { token: admin });
      const byId = Object.fromEntries(editions.body.items.map((e: any) => [e.id, e.indicators]));
      assert.equal(byId[nov.id].certificates, 2);
      assert.equal(byId[nov.id].completionRate, 0.5); // 2 of 4 enrolled
      assert.equal(byId[nov.id].goal, 3);
      assert.equal(byId[out.id].completionRate, null, 'sem inscritos informados = sem dados');
      assert.equal(byId[out.id].byStatus.canceled, 2);
    });

    it('horas certificadas e tempo até assinatura contam os assinados', async () => {
      const s = await student('dora lima');
      const c = await certificate(s, other.id, otherEdition.id, '2026-11-10');
      await inBatch(c, { sign: true });
      const res = await t.call(`/api/courses/${other.id}`, { token: admin });
      assert.equal(res.body.indicators.signedHours, 4);
      assert.equal(typeof res.body.indicators.daysToSign, 'number');
    });
  });

  // -------------------------------------------------------------------
  describe('busca global', () => {
    it('acha aluno com erro de digitação, curso, edição e código', async () => {
      const typo = await t.call(`/api/search?q=${encodeURIComponent('claudia cristna')}`, { token: admin });
      assert.equal(typo.status, 200);
      assert.equal(typo.body.students[0]?.name, 'Cláudia Cristina da Silva');
      assert.equal(typo.body.students[0].detail, 'claudia@exemplo.com');

      const courseRes = await t.call(`/api/search?q=${encodeURIComponent('FLUENCIA')}`, { token: admin });
      assert.equal(courseRes.body.courses[0]?.id, course.id);

      const editionRes = await t.call(`/api/search?q=${encodeURIComponent('turma nov')}`, { token: admin });
      assert.equal(editionRes.body.editions[0]?.id, nov.id);

      const [{ verification_code: code }] = await t.db.query<{ verification_code: string }>(
        'select verification_code from public.certificates order by created_at limit 1'
      );
      const codeRes = await t.call(`/api/search?q=${code}`, { token: admin });
      assert.equal(codeRes.body.certificates[0]?.code, code);

      const short = await t.call('/api/search?q=a', { token: admin });
      assert.deepEqual(short.body.students, []);
    });
  });

  // -------------------------------------------------------------------
  describe('mesclar alunos', () => {
    let kept: string;
    let removed: string;
    let removedSigned: string;
    let conflict: string;

    before(async () => {
      kept = await student('maria souza');
      removed = await student('maria de souza', { email: 'maria@exemplo.com', city: 'Leopoldina' });
      await certificate(kept, course.id, nov.id);
      conflict = await certificate(removed, course.id, nov.id);
      removedSigned = await certificate(removed, other.id, otherEdition.id);
      await inBatch(removedSigned, { sign: true });
    });

    it('só owner; prévia mostra conflito de edição e bloqueia', async () => {
      assert.equal((await t.call(`/api/students/${kept}/merge-preview?other=${removed}`, { token: admin })).status, 403);
      const preview = await t.call(`/api/students/${kept}/merge-preview?other=${removed}`, { token: owner });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      assert.equal(preview.body.moving, 2);
      assert.equal(preview.body.conflicts.length, 1);
      assert.equal(preview.body.conflicts[0].editionId, nov.id);
      assert.deepEqual(preview.body.newAliases, ['Maria de Souza']);
      assert.deepEqual(preview.body.filled, ['e-mail', 'cidade']);

      const blocked = await post(`/api/students/${kept}/merge`, { studentId: removed }, owner);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.code, 'merge_conflict');
      assert.equal((await post(`/api/students/${kept}/merge`, { studentId: kept }, owner)).status, 422);
    });

    it('move certificados (assinado também), cria apelido e completa os dados', async () => {
      await post(`/api/certificates/${conflict}/cancel`, { reason: 'duplicado' });
      const res = await post(`/api/students/${kept}/merge`, { studentId: removed }, owner);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.aliases, ['Maria de Souza']);
      assert.equal(res.body.email, 'maria@exemplo.com');
      assert.equal(res.body.city, 'Leopoldina');
      assert.equal(res.body.certificateList.length, 3);
      assert.equal(await status(removedSigned), 'signed');
      const [cert] = await t.db.query<{ student_id: string; printed_name: string }>(
        'select student_id, printed_name from public.certificates where id = $1',
        [removedSigned]
      );
      assert.equal(cert.student_id, kept);
      assert.equal(cert.printed_name, 'Maria de Souza', 'o texto assinado não muda');
      assert.equal((await t.db.query('select 1 from public.students where id = $1', [removed])).length, 0);
      const [merge] = await t.db.query<{ moved_certificates: number; removed_student_id: string }>(
        'select moved_certificates, removed_student_id from public.student_merges where kept_student_id = $1',
        [kept]
      );
      assert.equal(merge.moved_certificates, 2);
      assert.equal(merge.removed_student_id, removed);

      // the old name now finds the student who stayed
      const found = await t.call(`/api/search?q=${encodeURIComponent('maria de souza')}`, { token: admin });
      assert.equal(found.body.students[0].id, kept);
      const timeline = await t.call(`/api/students/${kept}/timeline`, { token: admin });
      assert.ok(timeline.body.items.some((e: any) => e.label === 'Mesclado com "Maria de Souza"'));
      // outside a merge, a signed certificate still can't change student
      await assert.rejects(t.db.query('update public.certificates set student_id = $2 where id = $1', [removedSigned, removed]));
    });

    it('homônimo: o nome do removido não vira apelido', async () => {
      const a = await student('joao pereira');
      const b = await student('JOÃO PEREIRA');
      const preview = await t.call(`/api/students/${a}/merge-preview?other=${b}`, { token: owner });
      assert.deepEqual(preview.body.newAliases, []);
      assert.match(preview.body.aliasSkipped, /outro cadastro ainda tem o nome/);
      const res = await post(`/api/students/${a}/merge`, { studentId: b }, owner);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.aliases, []);
    });
  });

  // -------------------------------------------------------------------
  describe('excluir e restaurar', () => {
    it('aluno: só owner; some das listas, da busca e dos indicadores; volta ao restaurar', async () => {
      const s = await student('helena prado');
      const c = await certificate(s, other.id, otherEdition.id);
      assert.equal((await t.call(`/api/students/${s}`, { method: 'DELETE', token: admin })).status, 403);
      const before = (await t.call(`/api/courses/${other.id}`, { token: admin })).body.indicators.certificates;

      const del = await t.call(`/api/students/${s}`, { method: 'DELETE', token: owner });
      assert.equal(del.status, 200, JSON.stringify(del.body));
      assert.equal((await t.call(`/api/students/${s}`, { token: admin })).status, 404);
      assert.equal((await t.call(`/api/certificates/${c}`, { token: admin })).status, 404);
      assert.equal((await t.call('/api/search?q=helena', { token: admin })).body.students.length, 0);
      assert.equal((await t.call(`/api/courses/${other.id}`, { token: admin })).body.indicators.certificates, before - 1);
      const deleted = await t.call('/api/deleted', { token: owner });
      assert.ok(deleted.body.items.some((i: any) => i.kind === 'student' && i.id === s && i.certificates === 1));
      assert.equal((await t.call('/api/deleted', { token: admin })).status, 403);

      const restored = await post(`/api/students/${s}/restore`, {}, owner);
      assert.equal(restored.status, 200, JSON.stringify(restored.body));
      assert.equal((await t.call(`/api/certificates/${c}`, { token: admin })).status, 200);
      assert.equal((await post(`/api/students/${s}/restore`, {}, owner)).body.code, 'not_deleted');
    });

    it('não exclui com certificado aguardando assinatura', async () => {
      const res = await t.call(`/api/courses/${course.id}`, { method: 'DELETE', token: owner });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'in_signing');
    });

    it('edição: nome liberado; restaurar com o nome em uso é recusado', async () => {
      const temp = (await post(`/api/courses/${other.id}/editions`, { name: 'Turma 2', startsOn: '2026-12-01', endsOn: '2026-12-15' })).body;
      assert.equal((await t.call(`/api/editions/${temp.id}`, { method: 'DELETE', token: owner })).status, 200);
      const again = await post(`/api/courses/${other.id}/editions`, { name: 'Turma 2', startsOn: '2026-12-01', endsOn: '2026-12-15' });
      assert.equal(again.status, 201, JSON.stringify(again.body));
      const refused = await post(`/api/editions/${temp.id}/restore`, {}, owner);
      assert.equal(refused.status, 409);
      assert.equal(refused.body.code, 'name_taken');
    });

    it('curso: some com as edições e volta com elas', async () => {
      const c = (await post('/api/courses', { name: 'Curso Temporário', defaultHours: 2, defaultModality: 'self_paced' })).body;
      const e = (await post(`/api/courses/${c.id}/editions`, { name: 'Única', startsOn: '2026-11-01', endsOn: '2026-11-02' })).body;
      assert.equal((await t.call(`/api/courses/${c.id}`, { method: 'DELETE', token: owner })).status, 200);
      assert.equal((await t.call(`/api/editions/${e.id}`, { token: admin })).status, 404);
      const list = await t.call('/api/courses', { token: admin });
      assert.ok(!list.body.items.some((x: any) => x.id === c.id));
      assert.equal((await post(`/api/editions/${e.id}/restore`, {}, owner)).body.code, 'course_deleted');
      assert.equal((await post(`/api/courses/${c.id}/restore`, {}, owner)).status, 200);
      assert.equal((await t.call(`/api/editions/${e.id}`, { token: admin })).status, 200);
      const actions = (await t.db.query<{ action: string }>('select action from public.audit_log where entity_id = $1 order by id', [c.id])).map(
        (r) => r.action
      );
      assert.ok(actions.includes('course.delete') && actions.includes('course.restore'));
    });
  });
});
