// Settings (M12, B9) through the real API on the real schema (PGlite):
// users (invite, level, deactivate/reactivate, "always one active owner"),
// the audit log screen (filters, facets, export) and the deleted items
// with filters.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startTestApp, type TestApp } from '../testing/testApp';

describe('configurações', () => {
  let t: TestApp;
  let ownerId: string;
  let owner: string;
  let adminId: string;
  let admin: string;

  const ownerClaims = { aal: 'aal2' as const, hasVerifiedFactor: true };

  before(async () => {
    t = await startTestApp();
    ownerId = await t.db.createUser({ role: 'owner', name: 'Dona Owner' });
    owner = t.login(ownerId, ownerClaims);
    adminId = await t.db.createUser({ role: 'admin', name: 'Adm Um' });
    admin = t.login(adminId);
  });
  after(() => t.close());

  describe('usuários', () => {
    it('só o owner (com 2FA) vê e altera', async () => {
      assert.equal((await t.call('/api/users', { token: admin })).status, 403);
      const noMfa = t.login(ownerId, { aal: 'aal1', hasVerifiedFactor: true });
      assert.equal((await t.call('/api/users', { token: noMfa })).body.code, 'mfa_required');
      assert.equal((await t.call('/api/users', { method: 'POST', token: admin, json: { name: 'X', email: 'x@x.com' } })).status, 403);

      const list = await t.call('/api/users', { token: owner });
      assert.equal(list.status, 200);
      const me = list.body.items.find((u: any) => u.id === ownerId);
      assert.equal(me.isMe, true);
      assert.equal(me.role, 'owner');
      assert.ok(list.body.items.some((u: any) => u.id === adminId && u.role === 'admin' && u.active));
    });

    it('convida, com nível, e-mail único e link para a página da senha', async () => {
      const res = await t.call('/api/users', {
        method: 'POST',
        token: owner,
        json: { name: '  Nova   Pessoa ', email: 'Nova@Exemplo.org' },
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.user.name, 'Nova Pessoa');
      assert.equal(res.body.user.email, 'nova@exemplo.org');
      assert.equal(res.body.user.role, 'admin');
      assert.equal(res.body.user.invitePending, true);
      const invite = t.directory.calls.find((c) => c.op === 'invite')!.args as any;
      assert.equal(invite.redirectTo, 'http://app.teste.local/recuperar-senha');

      const [log] = await t.db.query<{ actor_id: string; details: any }>(
        `select actor_id, details from public.audit_log where action = 'user.invite' and entity_id = $1`,
        [res.body.user.id]
      );
      assert.equal(log.actor_id, ownerId);
      assert.equal(log.details.email, 'nova@exemplo.org');

      const again = await t.call('/api/users', { method: 'POST', token: owner, json: { name: 'Outra', email: 'nova@exemplo.org' } });
      assert.equal(again.status, 409);
      assert.equal(again.body.code, 'email_exists');
      assert.equal((await t.call('/api/users', { method: 'POST', token: owner, json: { name: 'Sem', email: 'sem-arroba' } })).status, 422);
      assert.equal(
        (await t.call('/api/users', { method: 'POST', token: owner, json: { name: 'Nível', email: 'n@x.org', role: 'chefe' } })).status,
        422
      );

      const asOwner = await t.call('/api/users', { method: 'POST', token: owner, json: { name: 'Outro Owner', email: 'o2@x.org', role: 'owner' } });
      assert.equal(asOwner.status, 201);
      assert.equal(asOwner.body.user.role, 'owner');
      assert.ok(t.directory.calls.some((c) => c.op === 'setRole' && (c.args as any).id === asOwner.body.user.id));
    });

    it('muda o nível e desativa/reativa, cortando o acesso na hora', async () => {
      const id = await t.db.createUser({ role: 'admin', name: 'Pessoa Alvo' });
      const token = t.login(id);
      assert.equal((await t.call('/api/me', { token })).status, 200);

      const promoted = await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { role: 'owner' } });
      assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
      assert.equal(promoted.body.user.role, 'owner');
      // 2FA is optional for owners too: the new owner already gets in with the password.
      assert.equal((await t.call('/api/lists', { token })).status, 200);
      await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { role: 'admin' } });

      const off = await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { active: false } });
      assert.equal(off.status, 200);
      assert.equal(off.body.user.active, false);
      assert.equal((await t.call('/api/lists', { token })).body.code, 'inactive');
      assert.ok(t.directory.calls.some((c) => c.op === 'setBlocked' && (c.args as any).id === id && (c.args as any).blocked));

      const on = await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { active: true } });
      assert.equal(on.body.user.active, true);
      assert.equal((await t.call('/api/lists', { token })).status, 200);

      const actions = await t.db.query<{ action: string }>(
        `select action from public.audit_log where entity = 'user' and entity_id = $1 order by id`,
        [id]
      );
      assert.deepEqual(
        actions.map((a) => a.action),
        ['user.update_role', 'user.update_role', 'user.deactivate', 'user.reactivate']
      );

      // Same value: nothing recorded.
      await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { active: true } });
      const [{ count }] = await t.db.query<{ count: number }>(
        `select count(*)::int as count from public.audit_log where entity = 'user' and entity_id = $1`,
        [id]
      );
      assert.equal(count, 4);
    });

    it('não altera a própria conta e nunca fica sem owner ativo', async () => {
      const self = await t.call(`/api/users/${ownerId}`, { method: 'PATCH', token: owner, json: { active: false } });
      assert.equal(self.status, 409);
      assert.equal(self.body.code, 'self');
      assert.equal((await t.call(`/api/users/${ownerId}`, { method: 'PATCH', token: owner, json: { role: 'admin' } })).body.code, 'self');

      // The database rule still holds if every other owner is gone.
      await assert.rejects(
        t.db.tx(async (tx) => {
          await tx.query("update public.profiles set active = false where role = 'owner'");
        }),
        /sem nenhum owner ativo/
      );
    });

    it('avisa quando o Supabase Auth não confirma, sem desfazer o banco', async () => {
      const id = await t.db.createUser({ role: 'admin', name: 'Pessoa Aviso' });
      t.directory.failWith = 'fora do ar';
      try {
        const res = await t.call(`/api/users/${id}`, { method: 'PATCH', token: owner, json: { active: false } });
        assert.equal(res.status, 200);
        assert.equal(res.body.user.active, false);
        assert.match(res.body.warning, /fora do ar/);
        const invite = await t.call('/api/users', { method: 'POST', token: owner, json: { name: 'Falha', email: 'falha@x.org' } });
        assert.equal(invite.status, 500);
        assert.equal((await t.db.query("select 1 from auth.users where email = 'falha@x.org'")).length, 0);
      } finally {
        t.directory.failWith = null;
      }
    });

    it('mostra 2FA, convite pendente e último acesso', async () => {
      const id = await t.db.createUser({ role: 'admin', name: 'Pessoa Ativa' });
      await t.db.query(`update auth.users set last_sign_in_at = now() where id = $1`, [id]);
      await t.db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [id]);
      const user = (await t.call('/api/users', { token: owner })).body.items.find((u: any) => u.id === id);
      assert.equal(user.invitePending, false);
      assert.equal(user.mfaEnrolled, true);
      assert.ok(user.lastSignInAt);
    });
  });

  describe('registro de ações', () => {
    let courseId: string;

    before(async () => {
      const course = await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Curso Auditado', defaultHours: 8 } });
      assert.equal(course.status, 201, JSON.stringify(course.body));
      courseId = course.body.id;
      await t.call(`/api/courses/${courseId}`, { method: 'PATCH', token: owner, json: { defaultHours: 10 } });
      await t.db.query(`insert into public.audit_log (actor_id, action, entity, entity_id, created_at) values (null, 'template.create', 'template', null, '2026-01-10T12:00:00Z')`);
    });

    it('só o owner vê', async () => {
      assert.equal((await t.call('/api/audit-log', { token: admin })).status, 403);
      assert.equal((await t.call('/api/audit-log/facets', { token: admin })).status, 403);
      assert.equal((await t.call('/api/audit-log/export', { token: admin })).status, 403);
    });

    it('lista do mais recente, com rótulo, quem fez e o item', async () => {
      const res = await t.call(`/api/audit-log?entity=course&entityId=${courseId}`, { token: owner });
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.body.items.map((e: any) => e.action),
        ['course.update_hours', 'course.update', 'course.create']
      );
      const created = res.body.items[2];
      assert.equal(created.label, 'Curso criado');
      assert.equal(created.actor.id, adminId);
      assert.equal(created.actor.name, 'Adm Um');
      assert.equal(created.entityName, 'Curso Auditado');
      assert.equal(created.entityLabel, 'Curso');
    });

    it('filtra por quem fez, ação, período, texto e "sistema"; pagina', async () => {
      const byAdmin = (await t.call(`/api/audit-log?actor=${adminId}`, { token: owner })).body;
      assert.ok(byAdmin.items.length > 0 && byAdmin.items.every((e: any) => e.actor?.id === adminId));

      const byAction = (await t.call('/api/audit-log?action=user.invite', { token: owner })).body;
      assert.ok(byAction.total >= 2 && byAction.items.every((e: any) => e.action === 'user.invite'));

      const system = (await t.call('/api/audit-log?actor=system', { token: owner })).body;
      assert.equal(system.total, 1);
      assert.equal(system.items[0].actor, null);

      // 10/01/2026 12:00 UTC = 09:00 in Brasília.
      assert.equal((await t.call('/api/audit-log?from=2026-01-10&to=2026-01-10', { token: owner })).body.total, 1);
      assert.equal((await t.call('/api/audit-log?from=2026-01-11&to=2026-01-31', { token: owner })).body.total, 0);
      assert.equal((await t.call('/api/audit-log?from=10/01/2026', { token: owner })).status, 422);

      const text = (await t.call('/api/audit-log?q=nova@exemplo', { token: owner })).body;
      assert.equal(text.total, 1);
      assert.equal(text.items[0].action, 'user.invite');

      const page = (await t.call('/api/audit-log?pageSize=2&page=2', { token: owner })).body;
      assert.equal(page.items.length, 2);
      assert.equal(page.page, 2);
      assert.ok(page.total > 4);
    });

    it('opções dos filtros', async () => {
      const facets = (await t.call('/api/audit-log/facets', { token: owner })).body;
      assert.ok(facets.actors.some((a: any) => a.id === adminId && a.name === 'Adm Um'));
      const invite = facets.actions.find((a: any) => a.action === 'user.invite');
      assert.equal(invite.label, 'Usuário convidado');
      assert.ok(facets.entities.some((e: any) => e.entity === 'course' && e.label === 'Curso'));
    });

    it('exporta CSV e Excel com os filtros, e registra a exportação', async () => {
      const res = await fetch(`${t.url}/api/audit-log/export?format=csv&entity=course&entityId=${courseId}`, {
        headers: { Authorization: `Bearer ${owner}` },
      });
      assert.equal(res.status, 200);
      const text = await res.text();
      const lines = text.trim().split('\r\n');
      assert.equal(lines.length, 4);
      assert.match(lines[0], /Data e hora;Quem;Ação/);
      assert.match(lines[3], /Curso criado/);

      const xlsx = await fetch(`${t.url}/api/audit-log/export?format=xlsx`, { headers: { Authorization: `Bearer ${owner}` } });
      assert.equal(xlsx.status, 200);
      assert.match(xlsx.headers.get('content-type') ?? '', /spreadsheetml/);

      const [log] = await t.db.query<{ details: any }>(
        `select details from public.audit_log where action = 'audit_log.export' order by id limit 1`
      );
      assert.equal(log.details.format, 'csv');
      assert.equal(log.details.rows, 3);
    });
  });

  describe('itens excluídos', () => {
    let studentId: string;
    let courseId: string;
    let editionId: string;

    before(async () => {
      const course = await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Curso Excluível', defaultHours: 4 } });
      courseId = course.body.id;
      const other = await t.call('/api/courses', { method: 'POST', token: admin, json: { name: 'Curso Mantido', defaultHours: 4 } });
      const edition = await t.call(`/api/courses/${other.body.id}/editions`, {
        method: 'POST',
        token: admin,
        json: { name: 'Turma Única', startsOn: '2026-01-01', endsOn: '2026-02-01', modality: 'in_person' },
      });
      assert.equal(edition.status, 201, JSON.stringify(edition.body));
      editionId = edition.body.id;
      const [s] = await t.db.query<{ id: string }>(
        `insert into public.students (name, name_key, email, homonym_seq) values ('José Antônio', 'jose antonio', 'jose@x.org', 1) returning id`
      );
      studentId = s.id;
      for (const [path, id] of [
        ['students', studentId],
        ['courses', courseId],
        ['editions', editionId],
      ]) {
        const del = await t.call(`/api/${path}/${id}`, { method: 'DELETE', token: owner });
        assert.equal(del.status, 200, JSON.stringify(del.body));
      }
    });

    it('lista com totais por tipo e quem excluiu', async () => {
      const res = await t.call('/api/deleted', { token: owner });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.counts, { student: 1, course: 1, edition: 1 });
      assert.equal(res.body.total, 3);
      assert.ok(res.body.deleters.some((d: any) => d.id === ownerId));
      const edition = res.body.items.find((i: any) => i.kind === 'edition');
      assert.equal(edition.context, 'Curso Mantido');
      assert.ok(edition.courseId);
    });

    it('filtra por tipo, nome sem acento, e-mail, quem e período', async () => {
      const courses = (await t.call('/api/deleted?kind=course', { token: owner })).body;
      assert.equal(courses.items.length, 1);
      assert.equal(courses.items[0].id, courseId);
      assert.equal(courses.counts.student, 1); // the tabs keep their totals

      assert.equal((await t.call('/api/deleted?q=jose antonio', { token: owner })).body.items[0]?.id, studentId);
      assert.equal((await t.call('/api/deleted?q=JOSÉ', { token: owner })).body.total, 1);
      assert.equal((await t.call('/api/deleted?q=jose@x', { token: owner })).body.total, 1);
      assert.equal((await t.call('/api/deleted?q=turma', { token: owner })).body.items[0]?.id, editionId);
      assert.equal((await t.call(`/api/deleted?by=${adminId}`, { token: owner })).body.total, 0);
      assert.equal((await t.call(`/api/deleted?by=${ownerId}`, { token: owner })).body.total, 3);
      assert.equal((await t.call('/api/deleted?from=2020-01-01&to=2020-12-31', { token: owner })).body.total, 0);
      assert.equal((await t.call('/api/deleted?kind=aluno', { token: owner })).status, 422);
    });

    it('restaurar tira da lista e fica no registro de ações', async () => {
      assert.equal((await t.call(`/api/courses/${courseId}/restore`, { method: 'POST', token: owner })).status, 200);
      const res = (await t.call('/api/deleted', { token: owner })).body;
      assert.equal(res.counts.course, 0);
      const log = (await t.call(`/api/audit-log?entity=course&entityId=${courseId}`, { token: owner })).body;
      assert.deepEqual(
        log.items.slice(0, 2).map((e: any) => e.label),
        ['Curso restaurado', 'Curso excluído']
      );
    });
  });
});
