// settings/users.ts
// Users of the system (owner; docs/banco-de-dados/design.md §10, plan B9):
//
//   - invite by e-mail (Supabase Auth sends the link; there is no open
//     sign-up). The profile is created by the trigger on auth.users as
//     admin; inviting an owner sets the level right after;
//   - change the level (owner ↔ admin);
//   - deactivate / reactivate. A deactivated user is refused by the API at
//     the next request (auth.ts) and also blocked at the login (ban in
//     Supabase Auth), keeping all the history.
//
// "Always one active owner" is the database's rule (trigger
// profiles_keep_one_owner); on top of it the owner can't change or
// deactivate their own account here — another owner does it.
//
// The level is kept in two places: public.profiles.role (what the API
// reads) and app_metadata.role in Supabase Auth (what the trigger reads
// for a new user). Both are written; Auth is updated after the database
// commits, and a failure there is reported as a warning — the database
// value is the one that counts.

import type { SupabaseClient } from '@supabase/supabase-js';
import { audit } from '../audit';
import type { AuthUser, Role } from '../auth';
import type { Db } from '../db';
import { UserError } from '../errors';
import { Input } from '../catalog/input';

/** What the system needs from Supabase Auth's admin API. */
export interface UserDirectory {
  /** Creates the user and e-mails the invite link; returns the new id. */
  invite(input: { email: string; name: string; redirectTo: string | null }): Promise<{ id: string }>;
  setRole(id: string, role: Role): Promise<void>;
  /** Blocks (or unblocks) the login. */
  setBlocked(id: string, blocked: boolean): Promise<void>;
}

/** ~100 years: Supabase has no "forever" ban. */
const BAN_FOREVER = '876000h';

export function supabaseDirectory(client: SupabaseClient): UserDirectory {
  const fail = (error: { message?: string; code?: string; status?: number }): never => {
    const code = error.code ?? '';
    if (code === 'email_exists' || /already (been )?registered/i.test(error.message ?? '')) {
      throw new UserError('já existe um usuário com esse e-mail', 409, 'email_exists');
    }
    if (code === 'over_email_send_rate_limit' || /rate limit/i.test(error.message ?? '')) {
      throw new UserError('muitos e-mails enviados pelo login — aguarde alguns minutos e tente de novo', 429, 'rate_limited');
    }
    if (code === 'email_address_invalid') throw new UserError('e-mail inválido', 422, 'invalid_field');
    throw new UserError(`o login (Supabase Auth) recusou: ${error.message ?? 'erro desconhecido'}`, 502, 'auth_error');
  };
  return {
    async invite({ email, name, redirectTo }) {
      const { data, error } = await client.auth.admin.inviteUserByEmail(email, {
        data: { full_name: name },
        ...(redirectTo ? { redirectTo } : {}),
      });
      if (error || !data.user) return fail(error ?? { message: 'convite sem usuário' });
      return { id: data.user.id };
    },
    async setRole(id, role) {
      const { error } = await client.auth.admin.updateUserById(id, { app_metadata: { role } });
      if (error) fail(error);
    },
    async setBlocked(id, blocked) {
      const { error } = await client.auth.admin.updateUserById(id, { ban_duration: blocked ? BAN_FOREVER : 'none' });
      if (error) fail(error);
    },
  };
}

// ---------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------

export interface UserView {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  active: boolean;
  /** Invited and never logged in. */
  invitePending: boolean;
  mfaEnrolled: boolean;
  createdAt: string;
  invitedAt: string | null;
  lastSignInAt: string | null;
  /** Last entry of the user in the audit log. */
  lastActionAt: string | null;
  isMe: boolean;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

interface UserRow {
  id: string;
  full_name: string;
  role: Role;
  active: boolean;
  email: string | null;
  created_at: Date | string;
  invited_at: Date | string | null;
  last_sign_in_at: Date | string | null;
  mfa: boolean;
  last_action_at: Date | string | null;
}

const USER_SELECT = `
  select p.id, p.full_name, p.role, p.active, u.email, p.created_at, u.invited_at, u.last_sign_in_at,
         exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified') as mfa,
         (select max(a.created_at) from public.audit_log a where a.actor_id = p.id) as last_action_at
    from public.profiles p
    left join auth.users u on u.id = p.id`;

function toView(row: UserRow, me: AuthUser): UserView {
  return {
    id: row.id,
    name: row.full_name,
    email: row.email,
    role: row.role,
    active: row.active,
    invitePending: row.last_sign_in_at === null,
    mfaEnrolled: row.mfa,
    createdAt: iso(row.created_at)!,
    invitedAt: iso(row.invited_at),
    lastSignInAt: iso(row.last_sign_in_at),
    lastActionAt: iso(row.last_action_at),
    isMe: row.id === me.id,
  };
}

export async function listUsers(db: Db, me: AuthUser): Promise<UserView[]> {
  const rows = await db.query<UserRow>(`${USER_SELECT} order by p.active desc, p.role desc, lower(p.full_name), u.email`);
  return rows.map((r) => toView(r, me));
}

async function getUser(db: Db, me: AuthUser, id: string): Promise<UserView> {
  const [row] = await db.query<UserRow>(`${USER_SELECT} where p.id = $1`, [id]);
  if (!row) throw new UserError('usuário não encontrado', 404, 'not_found');
  return toView(row, me);
}

// ---------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: Role[] = ['owner', 'admin'];

function readRole(value: unknown): Role {
  if (!ROLES.includes(value as Role)) throw new UserError('nível inválido (use owner ou admin)', 422, 'invalid_field');
  return value as Role;
}

export interface UserChange {
  user: UserView;
  /** Supabase Auth didn't take the change (the database did). */
  warning?: string;
}

/** Runs the Auth update after the database committed; a failure becomes a warning. */
async function syncAuth(step: () => Promise<void>, what: string): Promise<string | undefined> {
  try {
    await step();
    return undefined;
  } catch (err) {
    console.error(`usuários: ${what} no Supabase Auth falhou: ${(err as Error).message}`);
    return `a alteração foi gravada, mas o login (Supabase Auth) não confirmou ${what}: ${(err as Error).message}`;
  }
}

export async function inviteUser(
  db: Db,
  directory: UserDirectory,
  me: AuthUser,
  body: unknown,
  redirectTo: string | null
): Promise<UserChange> {
  const input = new Input(body);
  const name = input.text('name', 'o nome', { required: true, max: 120 })!;
  if (name.length < 2) throw new UserError('informe um nome com pelo menos 2 caracteres', 422, 'invalid_field');
  const email = input.text('email', 'o e-mail', { required: true, max: 254 })!.toLowerCase();
  if (!EMAIL.test(email)) throw new UserError('e-mail inválido', 422, 'invalid_field');
  const role = input.has('role') ? readRole(input.raw('role')) : 'admin';

  const [taken] = await db.query('select 1 from auth.users where lower(email) = $1', [email]);
  if (taken) throw new UserError('já existe um usuário com esse e-mail', 409, 'email_exists');

  const { id } = await directory.invite({ email, name, redirectTo });
  await db.tx(async (tx) => {
    // The trigger on auth.users created the profile (as admin, with the
    // name of the invite's metadata). Set both explicitly anyway.
    const updated = await tx.query('update public.profiles set full_name = $2, role = $3 where id = $1 returning id', [id, name, role]);
    if (updated.length === 0) {
      await tx.query('insert into public.profiles (id, full_name, role) values ($1, $2, $3)', [id, name, role]);
    }
    await audit(tx, me, 'user.invite', 'user', id, { name, email, role });
  });
  const warning = role === 'owner' ? await syncAuth(() => directory.setRole(id, role), 'o nível') : undefined;
  return { user: await getUser(db, me, id), ...(warning ? { warning } : {}) };
}

interface LockedProfile {
  id: string;
  full_name: string;
  role: Role;
  active: boolean;
}

async function lockOther(tx: Db, me: AuthUser, id: string, what: string): Promise<LockedProfile> {
  const [row] = await tx.query<LockedProfile>('select id, full_name, role, active from public.profiles where id = $1 for update', [id]);
  if (!row) throw new UserError('usuário não encontrado', 404, 'not_found');
  if (row.id === me.id) throw new UserError(`você não pode ${what} da sua própria conta — peça a outro owner`, 409, 'self');
  return row;
}

export async function updateUser(db: Db, directory: UserDirectory, me: AuthUser, id: string, body: unknown): Promise<UserChange> {
  const input = new Input(body);
  const hasRole = input.has('role');
  const hasActive = input.has('active');
  if (!hasRole && !hasActive) throw new UserError('nada para alterar (envie "role" ou "active")', 422, 'invalid_field');
  const role = hasRole ? readRole(input.raw('role')) : null;
  const active = hasActive ? input.raw('active') : null;
  if (hasActive && typeof active !== 'boolean') throw new UserError('"active" precisa ser verdadeiro ou falso', 422, 'invalid_field');

  const changed = await db.tx(async (tx) => {
    const current = await lockOther(tx, me, id, hasRole && !hasActive ? 'mudar o nível' : 'desativar ou reativar');
    const out: { role?: Role; active?: boolean } = {};
    if (role !== null && role !== current.role) {
      await tx.query('update public.profiles set role = $2 where id = $1', [id, role]);
      await audit(tx, me, 'user.update_role', 'user', id, { name: current.full_name, from: current.role, to: role });
      out.role = role;
    }
    if (active !== null && active !== current.active) {
      await tx.query('update public.profiles set active = $2 where id = $1', [id, active]);
      await audit(tx, me, active ? 'user.reactivate' : 'user.deactivate', 'user', id, { name: current.full_name, role: role ?? current.role });
      out.active = active as boolean;
    }
    return out;
  });

  const warnings: string[] = [];
  if (changed.role) {
    const w = await syncAuth(() => directory.setRole(id, changed.role!), 'o nível');
    if (w) warnings.push(w);
  }
  if (changed.active !== undefined) {
    const w = await syncAuth(() => directory.setBlocked(id, !changed.active), changed.active ? 'o desbloqueio' : 'o bloqueio');
    if (w) warnings.push(w);
  }
  return { user: await getUser(db, me, id), ...(warnings.length ? { warning: warnings.join('; ') } : {}) };
}
