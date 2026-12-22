// auth.ts
// Login check for every API route (docs/arquitetura/design.md §3):
//
//   Authorization: Bearer <access_token do Supabase>
//     → token validated with Supabase Auth (auth.getUser)
//     → profile loaded from public.profiles (inactive → 403, checked on
//       every request, so deactivating a user cuts access at once)
//     → session older than SESSION_MAX_HOURS since the login → 401
//     → two-step verification (TOTP):
//         · user with a verified factor must be at aal2;
//         · owner must have a factor (mandatory 2FA).
//       The answer carries a `code` so the front knows where to send the
//       user ("mfa_required" → /login/2fa, "mfa_enroll_required" → enroll).
//
// `requireRole('owner')` guards the critical routes.

import type { NextFunction, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Db } from './db';
import { UserError } from './errors';

export type Role = 'owner' | 'admin';
export type Aal = 'aal1' | 'aal2';

export interface VerifiedToken {
  userId: string;
  email: string | null;
  aal: Aal;
  /** The user has at least one verified 2FA factor. */
  hasVerifiedFactor: boolean;
  /** When the user logged in (first authentication of the session), in ms. */
  authenticatedAt: number | null;
}

export interface TokenVerifier {
  /** null = invalid or expired token. */
  verify(token: string): Promise<VerifiedToken | null>;
}

export interface Profile {
  id: string;
  fullName: string;
  role: Role;
  active: boolean;
}

export interface ProfileStore {
  get(id: string): Promise<Profile | null>;
}

export interface AuthUser {
  id: string;
  email: string | null;
  name: string;
  role: Role;
  aal: Aal;
  mfaEnrolled: boolean;
  /** Why the user can't use the system yet (2FA pending), or null. */
  mfaPending: 'mfa_required' | 'mfa_enroll_required' | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// ---------------------------------------------------------------------
// Implementations
// ---------------------------------------------------------------------

/** Reads the payload of a JWT already validated elsewhere (no signature check here). */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** First authentication of the session, from the `amr` claim (seconds → ms). */
export function sessionStartFromClaims(claims: Record<string, unknown>): number | null {
  const amr = claims.amr;
  if (!Array.isArray(amr)) return null;
  const times = amr
    .map((entry) => (entry && typeof entry === 'object' ? Number((entry as { timestamp?: unknown }).timestamp) : NaN))
    .filter((t) => Number.isFinite(t) && t > 0);
  return times.length > 0 ? Math.min(...times) * 1000 : null;
}

export function supabaseTokenVerifier(client: SupabaseClient): TokenVerifier {
  return {
    async verify(token) {
      // getUser asks Supabase Auth: catches revoked sessions and deleted
      // users, and returns the user's 2FA factors.
      const { data, error } = await client.auth.getUser(token);
      if (error || !data.user) return null;
      const claims = decodeJwtPayload(token) ?? {};
      return {
        userId: data.user.id,
        email: data.user.email ?? null,
        aal: claims.aal === 'aal2' ? 'aal2' : 'aal1',
        hasVerifiedFactor: (data.user.factors ?? []).some((f) => f.status === 'verified'),
        authenticatedAt: sessionStartFromClaims(claims),
      };
    },
  };
}

export function dbProfileStore(db: Db): ProfileStore {
  return {
    async get(id) {
      const rows = await db.query<{ id: string; full_name: string; role: Role; active: boolean }>(
        'select id, full_name, role, active from public.profiles where id = $1',
        [id]
      );
      const row = rows[0];
      return row ? { id: row.id, fullName: row.full_name, role: row.role, active: row.active } : null;
    },
  };
}

// ---------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------

export interface AuthOptions {
  verifier: TokenVerifier;
  profiles: ProfileStore;
  sessionMaxHours: number;
  now?: () => number;
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

export function mfaPendingReason(role: Role, token: VerifiedToken): AuthUser['mfaPending'] {
  if (token.hasVerifiedFactor && token.aal !== 'aal2') return 'mfa_required';
  if (role === 'owner' && !token.hasVerifiedFactor) return 'mfa_enroll_required';
  return null;
}

const MFA_MESSAGES = {
  mfa_required: 'confirme o código do aplicativo autenticador para continuar',
  mfa_enroll_required: 'o owner precisa ativar a verificação em duas etapas antes de usar o sistema',
} as const;

/**
 * Authenticates the request and sets `req.user`. With `allowPendingMfa`
 * (only GET /api/me), a user who still has to complete 2FA gets through —
 * the front needs to know who they are to send them to the right step.
 */
export function requireAuth(options: AuthOptions, { allowPendingMfa = false } = {}) {
  const now = options.now ?? Date.now;
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = bearerToken(req);
      if (!token) throw new UserError('faça login para continuar', 401, 'unauthenticated');

      const verified = await options.verifier.verify(token);
      if (!verified) throw new UserError('sessão inválida ou expirada — faça login novamente', 401, 'unauthenticated');

      if (
        verified.authenticatedAt !== null &&
        now() - verified.authenticatedAt > options.sessionMaxHours * 3_600_000
      ) {
        throw new UserError(
          `sua sessão passou de ${options.sessionMaxHours} h — faça login novamente`,
          401,
          'session_expired'
        );
      }

      const profile = await options.profiles.get(verified.userId);
      if (!profile) throw new UserError('usuário sem perfil no sistema — fale com o owner', 403, 'no_profile');
      if (!profile.active) throw new UserError('usuário desativado — fale com o owner', 403, 'inactive');

      const mfaPending = mfaPendingReason(profile.role, verified);
      req.user = {
        id: profile.id,
        email: verified.email,
        name: profile.fullName,
        role: profile.role,
        aal: verified.aal,
        mfaEnrolled: verified.hasVerifiedFactor,
        mfaPending,
      };
      if (mfaPending && !allowPendingMfa) throw new UserError(MFA_MESSAGES[mfaPending], 403, mfaPending);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Only `role` (after requireAuth). Owner actions also need the 2FA step (aal2). */
export function requireRole(role: Role) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) return next(new UserError('faça login para continuar', 401, 'unauthenticated'));
    if (user.role !== role) return next(new UserError('você não tem permissão para esta ação', 403, 'forbidden'));
    if (role === 'owner' && user.aal !== 'aal2') {
      return next(new UserError(MFA_MESSAGES.mfa_required, 403, 'mfa_required'));
    }
    next();
  };
}

/** Same check as requireRole('owner'), for rules that depend on the item (e.g. a signed certificate). */
export function assertOwner(user: AuthUser, message = 'só o owner pode fazer isso'): void {
  if (user.role !== 'owner') throw new UserError(message, 403, 'forbidden');
  if (user.aal !== 'aal2') throw new UserError(MFA_MESSAGES.mfa_required, 403, 'mfa_required');
}

/** Lets through only the user who owns the item, or an owner. */
export function assertOwnerOrSelf(user: AuthUser, ownerId: string | null): void {
  if (user.role !== 'owner' && user.id !== ownerId) {
    throw new UserError('este item pertence a outro usuário', 403, 'forbidden');
  }
}
