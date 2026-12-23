// Login, permissions, 2FA and session rules (auth.ts), through the real API.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'net';
import { decodeJwtPayload, requireRole, sessionStartFromClaims, type AuthUser } from './auth';
import { translateDbError } from './dbErrors';
import { UserError } from './errors';
import { startTestApp, type TestApp } from './testing/testApp';

describe('login na API', () => {
  let t: TestApp;
  let admin: string;
  let owner: string;
  let inactive: string;

  before(async () => {
    t = await startTestApp();
    owner = await t.db.createUser({ role: 'owner', name: 'Dona do Sistema' });
    admin = await t.db.createUser({ role: 'admin', name: 'Pessoa Admin' });
    inactive = await t.db.createUser({ role: 'admin', name: 'Ex Admin', active: false });
  });
  after(() => t.close());

  it('health é público', async () => {
    assert.equal((await t.call('/api/health')).status, 200);
  });

  it('sem token → 401', async () => {
    const res = await t.call('/api/config');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'unauthenticated');
  });

  it('token inválido → 401', async () => {
    const res = await t.call('/api/config', { token: 'qualquer-coisa' });
    assert.equal(res.status, 401);
  });

  it('usuário desativado → 403', async () => {
    const res = await t.call('/api/config', { token: t.login(inactive) });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'inactive');
  });

  it('admin sem 2FA usa o sistema; /api/me devolve nome e nível', async () => {
    const token = t.login(admin);
    assert.equal((await t.call('/api/config', { token })).status, 200);
    const me = await t.call('/api/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.name, 'Pessoa Admin');
    assert.equal(me.body.role, 'admin');
    assert.deepEqual(me.body.mfa, { enrolled: false, pending: null });
  });

  it('admin com 2FA ativado precisa da segunda etapa (aal2)', async () => {
    const aal1 = t.login(admin, { hasVerifiedFactor: true, aal: 'aal1' });
    const res = await t.call('/api/config', { token: aal1 });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'mfa_required');
    const aal2 = t.login(admin, { hasVerifiedFactor: true, aal: 'aal2' });
    assert.equal((await t.call('/api/config', { token: aal2 })).status, 200);
  });

  it('owner sem 2FA (desligada por ele) entra só com a senha', async () => {
    const token = t.login(owner);
    assert.equal((await t.call('/api/config', { token })).status, 200);
    const me = await t.call('/api/me', { token });
    assert.deepEqual(me.body.mfa, { enrolled: false, pending: null });
  });

  it('owner com 2FA ligada precisa da segunda etapa', async () => {
    const token = t.login(owner, { hasVerifiedFactor: true, aal: 'aal1' });
    const res = await t.call('/api/config', { token });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'mfa_required');
  });

  it('owner com 2FA em aal2 passa', async () => {
    const token = t.login(owner, { hasVerifiedFactor: true, aal: 'aal2' });
    assert.equal((await t.call('/api/config', { token })).status, 200);
  });

  it('sessão com mais de 12 h desde o login → 401', async () => {
    const token = t.login(admin, { authenticatedAt: Date.now() - 13 * 3_600_000 });
    const res = await t.call('/api/config', { token });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'session_expired');
  });

  it('PATCH /api/me muda o nome e registra no audit log', async () => {
    const token = t.login(admin);
    const res = await t.call('/api/me', { method: 'PATCH', token, json: { name: '  Pessoa   Renomeada ' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Pessoa Renomeada');
    const [log] = await t.db.query<{ action: string; actor_id: string; details: { to: string } }>(
      "select action, actor_id, details from public.audit_log where action = 'profile.update_name'"
    );
    assert.equal(log.actor_id, admin);
    assert.equal(log.details.to, 'Pessoa Renomeada');
    assert.equal((await t.call('/api/me', { method: 'PATCH', token, json: { name: 'x' } })).status, 400);
  });
});

describe('requireRole', () => {
  const user = (role: 'owner' | 'admin', aal: 'aal1' | 'aal2', mfaEnrolled = true): AuthUser => ({
    id: 'u',
    email: null,
    name: 'U',
    role,
    aal,
    mfaEnrolled,
    mfaPending: null,
  });

  async function hit(u: AuthUser): Promise<{ status: number; code?: string }> {
    const app = express();
    app.get('/x', (req, _res, next) => ((req.user = u), next()), requireRole('owner'), (_req, res) => {
      res.json({ ok: true });
    });
    app.use((err: UserError, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(err.status).json({ code: err.code });
    });
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x`);
      return { status: res.status, ...((await res.json()) as { code?: string }) };
    } finally {
      server.close();
    }
  }

  it('admin em rota de owner → 403', async () => {
    assert.deepEqual(await hit(user('admin', 'aal2')), { status: 403, code: 'forbidden' });
  });

  it('owner com 2FA ligada, sem a segunda etapa → 403', async () => {
    assert.deepEqual(await hit(user('owner', 'aal1')), { status: 403, code: 'mfa_required' });
  });

  it('owner em aal2 → passa', async () => {
    assert.equal((await hit(user('owner', 'aal2'))).status, 200);
  });

  it('owner com 2FA desligada → passa só com a senha', async () => {
    assert.equal((await hit(user('owner', 'aal1', false))).status, 200);
  });
});

describe('claims do token', () => {
  it('lê o payload e o início da sessão (menor timestamp do amr)', () => {
    const payload = { aal: 'aal2', amr: [{ method: 'totp', timestamp: 2000 }, { method: 'password', timestamp: 1000 }] };
    const token = `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
    const claims = decodeJwtPayload(token)!;
    assert.equal(claims.aal, 'aal2');
    assert.equal(sessionStartFromClaims(claims), 1_000_000);
    assert.equal(sessionStartFromClaims({}), null);
    assert.equal(decodeJwtPayload('sem-pontos'), null);
  });
});

describe('tradução de erros do banco', () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp();
  });
  after(() => t.close());

  it('violação de unicidade conhecida vira mensagem legível', async () => {
    await t.db.query("insert into public.courses (name, name_key, default_hours) values ('Excel', 'excel', 10)");
    const err = await t.db
      .query("insert into public.courses (name, name_key, default_hours) values ('EXCEL', 'excel', 12)")
      .catch((e: unknown) => e);
    const translated = translateDbError(err);
    assert.equal(translated?.status, 409);
    assert.equal(translated?.message, 'já existe um curso com esse nome');
  });

  it('erro de trigger mantém a mensagem do trigger', async () => {
    const owner = await t.db.createUser({ role: 'owner' });
    const err = await t.db
      .query('update public.profiles set active = false where id = $1', [owner])
      .catch((e: unknown) => e);
    const translated = translateDbError(err);
    assert.equal(translated?.status, 409);
    assert.match(translated!.message, /sem nenhum owner ativo/);
  });

  it('erro qualquer não é traduzido', () => {
    assert.equal(translateDbError(new Error('x')), null);
  });
});
