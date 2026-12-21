// audit.ts
// Records who did what (public.audit_log). Call it with the same `db`
// (transaction) as the change it describes, so both are saved or neither.

import type { Db } from './db';

export interface Actor {
  id: string;
}

export async function audit(
  db: Db,
  actor: Actor | null,
  action: string,
  entity: string,
  entityId: string | null,
  details: Record<string, unknown> = {}
): Promise<void> {
  await db.query(
    'insert into public.audit_log (actor_id, action, entity, entity_id, details) values ($1, $2, $3, $4, $5::jsonb)',
    [actor?.id ?? null, action, entity, entityId, JSON.stringify(details)]
  );
}
