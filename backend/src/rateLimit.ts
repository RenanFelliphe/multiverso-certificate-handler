// rateLimit.ts
// Requests per user per minute (docs/arquitetura/design.md §3). In memory:
// enough for a single API instance; login attempts themselves are limited
// by Supabase Auth.

import type { NextFunction, Request, Response } from 'express';
import { UserError } from './errors';

export function rateLimitPerUser(limitPerMinute: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();

  setInterval(() => {
    const cutoff = now() - 60_000;
    for (const [key, w] of windows) if (w.start < cutoff) windows.delete(key);
  }, 60_000).unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.user?.id ?? `ip:${req.ip}`;
    const t = now();
    let w = windows.get(key);
    if (!w || t - w.start >= 60_000) {
      w = { start: t, count: 0 };
      windows.set(key, w);
    }
    w.count += 1;
    if (w.count > limitPerMinute) {
      res.setHeader('Retry-After', String(Math.ceil((w.start + 60_000 - t) / 1000)));
      next(new UserError('muitas requisições em pouco tempo — aguarde um minuto e tente de novo', 429, 'rate_limited'));
      return;
    }
    next();
  };
}
