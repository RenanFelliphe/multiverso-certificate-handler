// Registration (M4) through the real API on the real schema (PGlite):
// managed lists, courses, editions, students and the initial load.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { formatPersonName, nameKey } from '../nameNormalizer';
import { seedCatalog, SEED_COURSES } from '../seed';
import { startTestApp, type TestApp } from '../testing/testApp';

async function insertStudent(t: TestApp, name: string, extra: { email?: string; seq?: number } = {}): Promise<string> {
  const [{ id }] = await t.db.query<{ id: string }>(
    'insert into public.students (name, name_key, email, homonym_seq) values ($1, $2, $3, $4) returning id',
    [formatPersonName(name), nameKey(name), extra.email ?? null, extra.seq ?? 1]
  );
  return id;
}

async function insertCertificate(t: TestApp, studentId: string, courseId: string, editionId: string): Promise<string> {
  const [{ id }] = await t.db.query<{ id: string }>(
    `insert into public.certificates (student_id, course_id, edition_id, completion_date)
     values ($1, $2, $3, '2026-11-30') returning id`,
    [studentId, courseId, editionId]
  );
  return id;
}

async function auditActions(t: TestApp, entityId: string): Promise<string[]> {
  const rows = await t.db.query<{ action: string }>(
    'select action from public.audit_log where entity_id = $1 order by id',
    [entityId]
  );
  return rows.map((r) => r.action);
}

describe('cadastros', () => {
  let t: TestApp;
  let admin: string;
  let owner: string;

  before(async () => {
    t = await startTestApp();
    admin = t.login(await t.db.createUser({ role: 'admin', name: 'Ana Admin' }));
    owner = t.login(await t.db.createUser({ role: 'owner', name: 'Olga Owner' }), { hasVerifiedFactor: true, aal: 'aal2' });
  });
  after(() => t.close());

  // -------------------------------------------------------------------
  describe('listas gerenciadas', () => {
    it('admin lê, mas só o owner cria', async () => {
      const read = await t.call('/api/lists', { token: admin });
      assert.equal(read.status, 200);
      assert.deepEqual(Object.keys(read.body).sort(), ['areas', 'programs', 'sources']);

      const denied = await t.call('/api/lists/sources', { method: 'POST', token: admin, json: { name: 'Multiverso' } });
      assert.equal(denied.status, 403);
      assert.equal(denied.body.code, 'forbidden');

      const created = await t.call('/api/lists/sources', { method: 'POST', token: owner, json: { name: '  Multiverso ' } });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.name, 'Multiverso');
      assert.equal(created.body.active, true);
      assert.deepEqual(await auditActions(t, created.body.id), ['course_source.create']);
    });

    it('nome único sem diferenciar acento e maiúscula, em cada lista', async () => {
      await t.call('/api/lists/areas', { method: 'POST', token: owner, json: { name: 'Inteligência Artificial' } });
      const dup = await t.call('/api/lists/areas', { method: 'POST', token: owner, json: { name: 'INTELIGENCIA artificial' } });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.error, 'já existe uma área com esse nome');

      await t.call('/api/lists/programs', { method: 'POST', token: owner, json: { name: 'Rio Pomba Valley' } });
      const dupProgram = await t.call('/api/lists/programs', { method: 'POST', token: owner, json: { name: 'rio pomba valley' } });
      assert.equal(dupProgram.status, 409);
      assert.equal(dupProgram.body.error, 'já existe um programa com esse nome');

      // the same name in another list is fine
      const other = await t.call('/api/lists/sources', { method: 'POST', token: owner, json: { name: 'Inteligência Artificial' } });
      assert.equal(other.status, 201);
    });

    it('renomear e desativar/reativar (auditado); lista desconhecida → 404', async () => {
      const item = await t.call('/api/lists/sources', { method: 'POST', token: owner, json: { name: 'IBM' } });
      const renamed = await t.call(`/api/lists/sources/${item.body.id}`, {
        method: 'PATCH',
        token: owner,
        json: { name: 'IBM SkillsBuild' },
      });
      assert.equal(renamed.body.name, 'IBM SkillsBuild');
      const off = await t.call(`/api/lists/sources/${item.body.id}`, { method: 'PATCH', token: owner, json: { active: false } });
      assert.equal(off.body.active, false);
      assert.deepEqual(await auditActions(t, item.body.id), ['course_source.create', 'course_source.update', 'course_source.deactivate']);

      assert.equal((await t.call('/api/lists/cidades', { token: owner, method: 'POST', json: { name: 'x' } })).status, 404);
      assert.equal((await t.call(`/api/lists/sources/nao-e-id`, { token: owner, method: 'PATCH', json: {} })).status, 404);
      const admin403 = await t.call(`/api/lists/sources/${item.body.id}`, { method: 'PATCH', token: admin, json: { active: true } });
      assert.equal(admin403.status, 403);
    });
  });

  // -------------------------------------------------------------------
  describe('cursos', () => {
    let lists: { sources: { id: string; name: string; active: boolean }[]; areas: { id: string; name: string }[] };

    before(async () => {
      lists = (await t.call('/api/lists', { token: admin })).body;
    });

    const source = (name: string) => lists.sources.find((s) => s.name === name)!;

    it('admin cria curso com atributos; auditado', async () => {
      const res = await t.call('/api/courses', {
        method: 'POST',
        token: admin,
        json: {
          name: ' Fluência em   Inteligência Artificial ',
          defaultHours: '8,5',
          sourceId: source('Multiverso').id,
          areaId: lists.areas[0].id,
          level: 'introductory',
          defaultModality: 'live_online',
          annualGoal: 400,
          description: 'Curso de IA\npara todos',
          link: 'https://exemplo.org/ia',
          tags: ['IA', ' ia ', 'Jovens', ''],
        },
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const c = res.body;
      assert.equal(c.name, 'Fluência em Inteligência Artificial');
      assert.equal(c.defaultHours, 8.5);
      assert.equal(c.source.name, 'Multiverso');
      assert.equal(c.area.name, 'Inteligência Artificial');
      assert.equal(c.program, null);
      assert.equal(c.level, 'introductory');
      assert.equal(c.annualGoal, 400);
      assert.deepEqual(c.tags, ['IA', 'Jovens']);
      assert.equal(c.description, 'Curso de IA\npara todos');
      assert.equal(c.editions, 0);
      assert.equal(c.active, true);
      assert.deepEqual(await auditActions(t, c.id), ['course.create']);
    });

    it('nome duplicado (acento/maiúscula/pontuação) → 409', async () => {
      const res = await t.call('/api/courses', {
        method: 'POST',
        token: admin,
        json: { name: 'FLUENCIA em inteligencia artificial.', defaultHours: 8 },
      });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'já existe um curso com esse nome');
    });

    it('validações: carga, meta, link, nível, item desativado', async () => {
      const post = (json: Record<string, unknown>) =>
        t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Curso Validação', defaultHours: 4, ...json } });
      assert.equal((await post({ defaultHours: 0 })).status, 422);
      assert.equal((await post({ defaultHours: undefined })).status, 422);
      assert.equal((await post({ annualGoal: 0 })).status, 422);
      assert.equal((await post({ annualGoal: 2.5 })).status, 422);
      assert.equal((await post({ link: 'javascript:alert(1)' })).status, 422);
      assert.equal((await post({ level: 'expert' })).status, 422);
      const inactive = await post({ sourceId: source('IBM SkillsBuild').id });
      assert.equal(inactive.status, 422);
      assert.equal(inactive.body.error, 'a origem escolhida está desativada');
      assert.equal((await post({ name: '...' })).status, 422);
    });

    it('item desativado continua no curso que já o usa', async () => {
      const multiverso = source('Multiverso');
      const created = await t.call('/api/courses', {
        method: 'POST',
        token: admin,
        json: { name: 'Excel Básico', defaultHours: 10, sourceId: multiverso.id },
      });
      await t.call(`/api/lists/sources/${multiverso.id}`, { method: 'PATCH', token: owner, json: { active: false } });
      const kept = await t.call(`/api/courses/${created.body.id}`, {
        method: 'PATCH',
        token: admin,
        json: { sourceId: multiverso.id, description: 'Planilhas' },
      });
      assert.equal(kept.status, 200, JSON.stringify(kept.body));
      assert.equal(kept.body.source.active, false);
      assert.equal(kept.body.description, 'Planilhas');
      await t.call(`/api/lists/sources/${multiverso.id}`, { method: 'PATCH', token: owner, json: { active: true } });
    });

    it('carga horária padrão: só o owner altera (auditado)', async () => {
      const { body: course } = await t.call('/api/courses', {
        method: 'POST',
        token: admin,
        json: { name: 'Word Avançado', defaultHours: 6 },
      });
      const denied = await t.call(`/api/courses/${course.id}`, { method: 'PATCH', token: admin, json: { defaultHours: 8 } });
      assert.equal(denied.status, 403);
      // sending the same value along with other fields is fine for admin
      const same = await t.call(`/api/courses/${course.id}`, {
        method: 'PATCH',
        token: admin,
        json: { defaultHours: 6, name: 'Word Avançado 2026' },
      });
      assert.equal(same.status, 200);
      assert.equal(same.body.name, 'Word Avançado 2026');

      const ok = await t.call(`/api/courses/${course.id}`, { method: 'PATCH', token: owner, json: { defaultHours: 8 } });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.defaultHours, 8);
      const actions = await auditActions(t, course.id);
      assert.deepEqual(actions, ['course.create', 'course.update', 'course.update', 'course.update_hours']);
    });

    it('desativar e reativar (admin)', async () => {
      const { body: course } = await t.call('/api/courses', {
        method: 'POST',
        token: admin,
        json: { name: 'Curso Pausado', defaultHours: 2 },
      });
      const off = await t.call(`/api/courses/${course.id}`, { method: 'PATCH', token: admin, json: { active: false } });
      assert.equal(off.body.active, false);
      assert.deepEqual(await auditActions(t, course.id), ['course.create', 'course.deactivate']);
    });

    it('lista com filtros; curso excluído some; id inválido → 404', async () => {
      const all = await t.call('/api/courses', { token: admin });
      assert.ok(all.body.items.length >= 4);
      const byQ = await t.call(`/api/courses?q=${encodeURIComponent('inteligencia')}`, { token: admin });
      assert.deepEqual(byQ.body.items.map((c: { name: string }) => c.name), ['Fluência em Inteligência Artificial']);
      const byArea = await t.call(`/api/courses?area=${lists.areas[0].id}`, { token: admin });
      assert.equal(byArea.body.items.length, 1);
      const inactive = await t.call('/api/courses?status=inactive', { token: admin });
      assert.deepEqual(inactive.body.items.map((c: { name: string }) => c.name), ['Curso Pausado']);
      const byTag = await t.call('/api/courses?tag=jovens', { token: admin });
      assert.equal(byTag.body.items.length, 1);
      const byLevel = await t.call('/api/courses?level=introductory', { token: admin });
      assert.equal(byLevel.body.items.length, 1);

      const target = all.body.items.find((c: { name: string }) => c.name === 'Excel Básico');
      await t.db.query('update public.courses set deleted_at = now() where id = $1', [target.id]);
      const after = await t.call('/api/courses', { token: admin });
      assert.ok(!after.body.items.some((c: { id: string }) => c.id === target.id));
      assert.equal((await t.call(`/api/courses/${target.id}`, { token: admin })).status, 404);
      assert.equal((await t.call('/api/courses/123', { token: admin })).status, 404);
      // the name of a deleted course can be reused
      const reused = await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Excel Básico', defaultHours: 10 } });
      assert.equal(reused.status, 201);
    });

    it('sem login → 401', async () => {
      assert.equal((await t.call('/api/courses')).status, 401);
    });
  });

  // -------------------------------------------------------------------
  describe('edições', () => {
    let course: { id: string };
    let plain: { id: string };

    before(async () => {
      course = (
        await t.call('/api/courses', {
          method: 'POST',
          token: admin,
          json: { name: 'IA para Educadores', defaultHours: 8, defaultModality: 'in_person' },
        })
      ).body;
      plain = (await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Sem Modalidade', defaultHours: 3 } }))
        .body;
    });

    const create = (courseId: string, json: Record<string, unknown>) =>
      t.call(`/api/courses/${courseId}/editions`, { method: 'POST', token: admin, json });

    it('cria com a modalidade padrão do curso; auditado', async () => {
      const res = await create(course.id, {
        name: 'Turma Nov/2026',
        startsOn: '2026-11-01',
        endsOn: '2026-11-30',
        city: 'Cataguases',
        instructors: 'Ana e Bruno',
        goal: 50,
        enrolledCount: 60,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.modality, 'in_person');
      assert.equal(res.body.startsOn, '2026-11-01');
      assert.equal(res.body.endsOn, '2026-11-30');
      assert.equal(res.body.status, 'open');
      assert.equal(res.body.goal, 50);
      assert.equal(res.body.courseName, 'IA para Educadores');
      assert.deepEqual(await auditActions(t, res.body.id), ['edition.create']);
    });

    it('validações: período, modalidade, nome único no curso', async () => {
      const badPeriod = await create(course.id, { name: 'X', startsOn: '2026-11-10', endsOn: '2026-11-01' });
      assert.equal(badPeriod.status, 422);
      assert.equal((await create(course.id, { name: 'X', startsOn: '2026-02-30', endsOn: '2026-03-01' })).status, 422);
      const noModality = await create(plain.id, { name: 'X', startsOn: '2026-01-01', endsOn: '2026-01-02' });
      assert.equal(noModality.status, 422);
      assert.match(noModality.body.error, /modalidade/);
      assert.equal(
        (await create(plain.id, { name: 'X', startsOn: '2026-01-01', endsOn: '2026-01-02', modality: 'self_paced' })).status,
        201
      );
      const dup = await create(course.id, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30' });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.error, 'já existe uma edição com esse nome neste curso');
      // same name in another course
      assert.equal(
        (await create(plain.id, { name: 'Turma Nov/2026', startsOn: '2026-11-01', endsOn: '2026-11-30', modality: 'hybrid' }))
          .status,
        201
      );
      assert.equal((await create(course.id, { name: 'Y', startsOn: '2026-01-01', endsOn: '2026-01-02', goal: 0 })).status, 422);
    });

    it('datas por dias de aula: início e fim seguem os dias; volta a intervalo', async () => {
      const own = (await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Curso por Dias', defaultHours: 4, defaultModality: 'live_online' } }))
        .body;
      const res = await create(own.id, { name: 'Turma Dias', dateMode: 'days', classDays: ['2026-12-18', '2026-12-04', '2026-12-11', '2026-12-04'] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.dateMode, 'days');
      assert.deepEqual(res.body.classDays, ['2026-12-04', '2026-12-11', '2026-12-18']);
      assert.equal(res.body.startsOn, '2026-12-04');
      assert.equal(res.body.endsOn, '2026-12-18');

      assert.equal((await create(own.id, { name: 'Sem dias', dateMode: 'days', classDays: [] })).status, 422);
      assert.equal((await create(own.id, { name: 'Dia ruim', dateMode: 'days', classDays: ['2026-02-30'] })).status, 422);

      const back = await t.call(`/api/editions/${res.body.id}`, {
        method: 'PATCH',
        token: admin,
        json: { dateMode: 'interval', startsOn: '2026-12-01', endsOn: '2026-12-20' },
      });
      assert.equal(back.status, 200, JSON.stringify(back.body));
      assert.equal(back.body.dateMode, 'interval');
      assert.deepEqual(back.body.classDays, []);
      assert.equal(back.body.startsOn, '2026-12-01');
    });

    it('lista da mais recente para a mais antiga', async () => {
      await create(course.id, { name: 'Turma Out/2026', startsOn: '2026-10-01', endsOn: '2026-10-31' });
      await create(course.id, { name: 'Turma Dez/2026', startsOn: '2026-12-01', endsOn: '2026-12-20' });
      const res = await t.call(`/api/courses/${course.id}/editions`, { token: admin });
      assert.deepEqual(
        res.body.items.map((e: { name: string }) => e.name),
        ['Turma Dez/2026', 'Turma Nov/2026', 'Turma Out/2026']
      );
      const c = await t.call(`/api/courses/${course.id}`, { token: admin });
      assert.equal(c.body.editions, 3);
      assert.equal(c.body.openEditions, 3);
    });

    it('editar, encerrar e reabrir (auditado)', async () => {
      const { body: list } = await t.call(`/api/courses/${course.id}/editions`, { token: admin });
      const ed = list.items[0];
      const patched = await t.call(`/api/editions/${ed.id}`, {
        method: 'PATCH',
        token: admin,
        json: { endsOn: '2026-12-22', modality: 'hybrid', city: '', enrolledCount: 0 },
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      assert.equal(patched.body.endsOn, '2026-12-22');
      assert.equal(patched.body.modality, 'hybrid');
      assert.equal(patched.body.enrolledCount, 0);
      const badEnd = await t.call(`/api/editions/${ed.id}`, { method: 'PATCH', token: admin, json: { endsOn: '2026-11-01' } });
      assert.equal(badEnd.status, 422);

      const closed = await t.call(`/api/editions/${ed.id}/close`, { method: 'POST', token: admin });
      assert.equal(closed.body.status, 'closed');
      assert.equal((await t.call(`/api/editions/${ed.id}/close`, { method: 'POST', token: admin })).status, 409);
      const reopened = await t.call(`/api/editions/${ed.id}/reopen`, { method: 'POST', token: admin });
      assert.equal(reopened.body.status, 'open');
      assert.deepEqual(await auditActions(t, ed.id), ['edition.create', 'edition.update', 'edition.close', 'edition.reopen']);
      assert.equal((await t.call('/api/editions/nao-existe', { token: admin })).status, 404);
    });

    it('curso desativado não recebe novas edições', async () => {
      await t.call(`/api/courses/${plain.id}`, { method: 'PATCH', token: admin, json: { active: false } });
      const res = await create(plain.id, { name: 'Z', startsOn: '2026-01-01', endsOn: '2026-01-02', modality: 'hybrid' });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'course_inactive');
    });

    it('contagem de certificados (cancelados e excluídos não contam)', async () => {
      const { body: list } = await t.call(`/api/courses/${course.id}/editions`, { token: admin });
      const ed = list.items.find((e: { name: string }) => e.name === 'Turma Nov/2026');
      const s1 = await insertStudent(t, 'Carla Contagem');
      const s2 = await insertStudent(t, 'Davi Contagem');
      const s3 = await insertStudent(t, 'Eva Excluída');
      await insertCertificate(t, s1, course.id, ed.id);
      const canceled = await insertCertificate(t, s2, course.id, ed.id);
      await t.db.query("update public.certificates set status = 'canceled', canceled_at = now() where id = $1", [canceled]);
      await insertCertificate(t, s3, course.id, ed.id);
      await t.db.query('update public.students set deleted_at = now() where id = $1', [s3]);

      const edition = await t.call(`/api/editions/${ed.id}`, { token: admin });
      assert.equal(edition.body.certificates, 1);
      const c = await t.call(`/api/courses/${course.id}`, { token: admin });
      assert.equal(c.body.certificates, 1);
      assert.equal(c.body.students, 1);
    });
  });

  // -------------------------------------------------------------------
  describe('alunos', () => {
    let claudia: string;

    before(async () => {
      claudia = await insertStudent(t, 'CLÁUDIA cristina da silva', { email: 'claudia@exemplo.com' });
      await insertStudent(t, 'Bruno Alves de Lima');
      await insertStudent(t, 'Bruna Alves');
      const merged = await insertStudent(t, 'Zé Removido');
      await t.db.query('delete from public.students where id = $1', [merged]);
      await t.db.query("insert into public.student_aliases (name_key, student_id) values ('claudia c silva', $1)", [claudia]);
    });

    it('busca sem acento, por apelido e por e-mail; paginação', async () => {
      const byName = await t.call(`/api/students?q=${encodeURIComponent('claudia')}`, { token: admin });
      assert.equal(byName.status, 200);
      assert.deepEqual(byName.body.items.map((s: { name: string }) => s.name), ['Cláudia Cristina da Silva']);
      const byAlias = await t.call(`/api/students?q=${encodeURIComponent('Claudia C. Silva')}`, { token: admin });
      assert.equal(byAlias.body.items[0]?.id, claudia);
      const byEmail = await t.call('/api/students?q=claudia%40exemplo', { token: admin });
      assert.equal(byEmail.body.items[0]?.id, claudia);
      const wildcard = await t.call('/api/students?q=%25', { token: admin });
      assert.equal(wildcard.body.total, 0);

      const page = await t.call('/api/students?q=alves&pageSize=1&page=2', { token: admin });
      assert.equal(page.body.total, 2);
      assert.equal(page.body.items.length, 1);
      assert.equal(page.body.items[0].name, 'Bruno Alves de Lima');
    });

    it('filtro por curso; excluído não aparece', async () => {
      const [{ id: courseId }] = await t.db.query<{ id: string }>("select id from public.courses where name = 'IA para Educadores'");
      const res = await t.call(`/api/students?course=${courseId}`, { token: admin });
      assert.deepEqual(res.body.items.map((s: { name: string }) => s.name), ['Carla Contagem']);
    });

    it('perfil com apelidos e certificados', async () => {
      const res = await t.call(`/api/students/${claudia}`, { token: admin });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.aliases, ['Claudia C Silva']);
      assert.deepEqual(res.body.certificateList, []);
      const [{ id: carla }] = await t.db.query<{ id: string }>("select id from public.students where name = 'Carla Contagem'");
      const withCert = await t.call(`/api/students/${carla}`, { token: admin });
      assert.equal(withCert.body.certificateList.length, 1);
      assert.equal(withCert.body.certificateList[0].hours, 8);
      assert.equal(withCert.body.certificateList[0].editionName, 'Turma Nov/2026');
      assert.equal((await t.call('/api/students/00000000-0000-0000-0000-000000000000', { token: admin })).status, 404);
    });

    it('edita atributos com normalização; telefone e nascimento mascarados no audit', async () => {
      const res = await t.call(`/api/students/${claudia}`, {
        method: 'PATCH',
        token: admin,
        json: {
          email: ' Claudia.Nova@Exemplo.com ',
          city: 'são joão nepomuceno',
          state: 'Minas Gerais',
          phone: '(32) 99999-1234',
          birthDate: '07/08/2001',
          gender: 'Feminino',
          educationLevel: 'Ensino médio completo',
        },
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const s = res.body.student;
      assert.equal(s.email, 'claudia.nova@exemplo.com');
      assert.equal(s.city, 'São João Nepomuceno');
      assert.equal(s.state, 'MG');
      assert.equal(s.phone, '32999991234');
      assert.equal(s.birthDate, '2001-08-07');
      assert.equal(s.gender, 'female');
      assert.equal(s.educationLevel, 'high_school');
      assert.deepEqual(res.body.warnings, []);

      const [log] = await t.db.query<{ details: Record<string, { from: unknown; to: unknown }> }>(
        "select details from public.audit_log where action = 'student.update' and entity_id = $1",
        [claudia]
      );
      assert.deepEqual(log.details.phone, { from: '…', to: '…' });
      assert.deepEqual(log.details.state, { from: null, to: 'MG' });

      const bad = (json: Record<string, unknown>) => t.call(`/api/students/${claudia}`, { method: 'PATCH', token: admin, json });
      assert.equal((await bad({ gender: 'talvez' })).status, 422);
      assert.equal((await bad({ state: 'XX' })).status, 422);
      assert.equal((await bad({ email: 'sem-arroba' })).status, 422);
      assert.equal((await bad({ birthDate: '2999-01-01' })).status, 422);
      assert.equal((await bad({ name: '123' })).status, 422);

      const cleared = await bad({ phone: '', city: null });
      assert.equal(cleared.body.student.phone, null);
      assert.equal(cleared.body.student.city, null);
    });

    it('renomear para o nome de outro aluno vira homônimo seguinte, com aviso', async () => {
      const [{ id: bruna }] = await t.db.query<{ id: string }>("select id from public.students where name = 'Bruna Alves'");
      const res = await t.call(`/api/students/${bruna}`, {
        method: 'PATCH',
        token: admin,
        json: { name: 'BRUNO ALVES DE LIMA' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.student.name, 'Bruno Alves de Lima');
      assert.equal(res.body.student.homonymSeq, 2);
      assert.equal(res.body.student.homonyms, 1);
      assert.equal(res.body.warnings.length, 1);

      // only capitalization: same identity, no warning
      const fix = await t.call(`/api/students/${claudia}`, { method: 'PATCH', token: admin, json: { name: 'cláudia CRISTINA da silva' } });
      assert.deepEqual(fix.body.warnings, []);
      assert.equal(fix.body.student.homonymSeq, 1);

      // the name of a merged student (alias) is refused by the database
      const alias = await t.call(`/api/students/${bruna}`, { method: 'PATCH', token: admin, json: { name: 'Claudia C Silva' } });
      assert.equal(alias.status, 409);
    });
  });

  // -------------------------------------------------------------------
  describe('carga inicial', () => {
    it('cria listas e cursos; rodar de novo não duplica nem sobrescreve', async () => {
      const fresh = await startTestApp();
      try {
        const first = await seedCatalog(fresh.db);
        assert.equal(first.courses, SEED_COURSES.length);
        assert.ok(first.lists >= 5);
        await fresh.db.query("update public.courses set default_hours = 99 where name = 'Fluência Inteligência Artificial'");
        const second = await seedCatalog(fresh.db);
        assert.deepEqual(second, { lists: 0, courses: 0 });
        const [course] = await fresh.db.query<{ default_hours: number; source: string; area: string }>(
          `select c.default_hours::float8 as default_hours, s.name as source, a.name as area
             from public.courses c join public.course_sources s on s.id = c.source_id
             join public.subject_areas a on a.id = c.subject_area_id
            where c.name = 'Fluência Inteligência Artificial'`
        );
        assert.deepEqual(course, { default_hours: 99, source: 'Multiverso', area: 'Inteligência Artificial' });
      } finally {
        await fresh.close();
      }
    });
  });
});
