// catalog/deletion.ts
// Reversible deletion of students, courses and editions (owner;
// docs/arquitetura/design.md §2, docs/cursos-alunos-dashboards/design.md §10.1):
//
//   - the item gets deleted_at/deleted_by and disappears from lists,
//     search, dashboards and imports; its certificates are hidden along
//     (hidden_by_deletion) and stop counting;
//   - restoring brings everything back as it was;
//   - a deleted course/edition frees its name: restoring is refused while
//     another one uses it (rename that one first);
//   - not while one of its certificates is in a batch awaiting signature
//     (the signed return would land on a hidden certificate).
//
// Editions of a deleted course aren't marked: they are hidden with the
// course and come back with it.

import { audit } from '../audit';
import type { AuthUser } from '../auth';
import type { Db } from '../db';
import { UserError } from '../errors';

export type DeletableKind = 'student' | 'course' | 'edition';

const TABLES: Record<DeletableKind, { table: string; label: string; certificateColumn: string; notFound: string }> = {
  student: { table: 'students', label: 'aluno', certificateColumn: 'student_id', notFound: 'aluno não encontrado' },
  course: { table: 'courses', label: 'curso', certificateColumn: 'course_id', notFound: 'curso não encontrado' },
  edition: { table: 'editions', label: 'edição', certificateColumn: 'edition_id', notFound: 'edição não encontrada' },
};

interface ItemRow {
  id: string;
  name: string;
  name_key: string | null;
  course_id: string | null;
  deleted_at: Date | string | null;
}

async function lockItem(tx: Db, kind: DeletableKind, id: string): Promise<ItemRow> {
  const { table, notFound } = TABLES[kind];
  const extra = kind === 'edition' ? 'null::text as name_key, course_id' : 'name_key, null::uuid as course_id';
  const [row] = await tx.query<ItemRow>(`select id, name, ${extra}, deleted_at from public.${table} where id = $1 for update`, [id]);
  if (!row) throw new UserError(notFound, 404, 'not_found');
  if (kind === 'edition') {
    const [course] = await tx.query<{ deleted: boolean }>('select deleted_at is not null as deleted from public.courses where id = $1', [
      row.course_id,
    ]);
    if (course?.deleted) {
      throw new UserError('o curso desta edição está excluído: restaure o curso (as edições voltam com ele)', 409, 'course_deleted');
    }
  }
  return row;
}

export async function deleteItem(db: Db, user: AuthUser, kind: DeletableKind, id: string): Promise<{ id: string; deletedAt: string }> {
  const { table, label, certificateColumn, notFound } = TABLES[kind];
  return db.tx(async (tx) => {
    const item = await lockItem(tx, kind, id);
    if (item.deleted_at) throw new UserError(notFound, 404, 'not_found');
    const [{ signing, certificates }] = await tx.query<{ signing: number; certificates: number }>(
      `select count(*) filter (where status = 'in_signing')::int as signing,
              count(*) filter (where status <> 'canceled')::int as certificates
         from public.certificates where ${certificateColumn} = $1`,
      [id]
    );
    if (signing > 0) {
      throw new UserError(
        `${signing === 1 ? 'um certificado' : `${signing} certificados`} ${kind === 'edition' ? 'desta' : 'deste'} ${label} ` +
          `${signing === 1 ? 'está' : 'estão'} num lote aguardando assinatura: espere o retorno assinado ou cancele o lote antes de excluir`,
        409,
        'in_signing'
      );
    }
    const [row] = await tx.query<{ deleted_at: Date | string }>(
      `update public.${table} set deleted_at = now(), deleted_by = $2 where id = $1 returning deleted_at`,
      [id, user.id]
    );
    await audit(tx, user, `${kind}.delete`, kind, id, { name: item.name, hiddenCertificates: certificates });
    return { id, deletedAt: row.deleted_at instanceof Date ? row.deleted_at.toISOString() : String(row.deleted_at) };
  });
}

export async function restoreItem(db: Db, user: AuthUser, kind: DeletableKind, id: string): Promise<{ id: string }> {
  const { table } = TABLES[kind];
  return db.tx(async (tx) => {
    const item = await lockItem(tx, kind, id);
    if (!item.deleted_at) throw new UserError(`${kind === 'edition' ? 'a edição' : `o ${TABLES[kind].label}`} não está excluído(a)`, 409, 'not_deleted');
    if (kind === 'course') {
      const [taken] = await tx.query('select 1 from public.courses where name_key = $1 and deleted_at is null and id <> $2', [
        item.name_key,
        id,
      ]);
      if (taken) {
        throw new UserError(`já existe outro curso chamado "${item.name}": renomeie-o antes de restaurar este`, 409, 'name_taken');
      }
    }
    if (kind === 'edition') {
      const [taken] = await tx.query(
        'select 1 from public.editions where course_id = $1 and name = $2 and deleted_at is null and id <> $3',
        [item.course_id, item.name, id]
      );
      if (taken) {
        throw new UserError(`o curso já tem outra edição chamada "${item.name}": renomeie-a antes de restaurar esta`, 409, 'name_taken');
      }
    }
    if (kind === 'student') {
      // While deleted, imports may have recreated the person as a new homonym.
      const [taken] = await tx.query('select 1 from public.students where name_key = $1 and deleted_at is null and id <> $2', [
        item.name_key,
        id,
      ]);
      await tx.query(`update public.${table} set deleted_at = null, deleted_by = null where id = $1`, [id]);
      await audit(tx, user, 'student.restore', 'student', id, { name: item.name, homonymExists: Boolean(taken) });
      return { id };
    }
    await tx.query(`update public.${table} set deleted_at = null, deleted_by = null where id = $1`, [id]);
    await audit(tx, user, `${kind}.restore`, kind, id, { name: item.name });
    return { id };
  });
}
