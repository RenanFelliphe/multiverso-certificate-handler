// catalog/merge.ts
// Merging duplicated students (owner; docs/cursos-alunos-dashboards/design.md §9.2):
//
//   - the owner chooses the student who stays; the other one's
//     certificates (all of them, signed included) move to it;
//   - blocked when both have an active certificate in the same edition
//     (cancel one first);
//   - the removed student's name becomes an alias (student_aliases), and
//     its aliases move too, so future imports with that name fall on the
//     student who stayed — unless another student still has that treated
//     name (a homonym: the import asks which one it is);
//   - attributes the student who stays doesn't have are filled from the
//     removed one (nothing already filled is overwritten);
//   - recorded in student_merges and in the audit log; the removed student
//     is deleted for good. No automatic undo.
//
// The preview (same checks, nothing written) is what the screen shows
// before confirming.

import { audit } from '../audit';
import type { AuthUser } from '../auth';
import type { Db } from '../db';
import { UserError } from '../errors';
import { Input } from './input';
import { getStudent, type StudentView } from './students';

const ATTRIBUTES = [
  { field: 'email', column: 'email', label: 'e-mail' },
  { field: 'city', column: 'city', label: 'cidade' },
  { field: 'state', column: 'state', label: 'UF' },
  { field: 'phone', column: 'phone', label: 'telefone' },
  { field: 'birthDate', column: 'birth_date', label: 'nascimento' },
  { field: 'gender', column: 'gender', label: 'gênero' },
  { field: 'educationLevel', column: 'education_level', label: 'escolaridade' },
] as const;

export interface MergeConflict {
  editionId: string;
  editionName: string;
  courseName: string;
}

export interface MergePreview {
  kept: StudentView;
  removed: StudentView;
  /** Certificates that move (canceled ones included). */
  moving: number;
  /** Editions where both have an active certificate: the merge is blocked. */
  conflicts: MergeConflict[];
  /** Names that become aliases of the student who stays. */
  newAliases: string[];
  /** The removed name doesn't become an alias, and why. */
  aliasSkipped: string | null;
  /** Attributes filled from the removed student. */
  filled: string[];
}

async function conflicts(db: Db, keptId: string, removedId: string): Promise<MergeConflict[]> {
  return db.query<MergeConflict>(
    `select e.id as "editionId", e.name as "editionName", co.name as "courseName"
       from public.certificates a
       join public.certificates b on b.edition_id = a.edition_id and b.student_id = $2 and b.status <> 'canceled'
       join public.editions e on e.id = a.edition_id
       join public.courses co on co.id = a.course_id
      where a.student_id = $1 and a.status <> 'canceled'
      order by co.name, e.name`,
    [keptId, removedId]
  );
}

async function preview(db: Db, keptId: string, removedId: string): Promise<MergePreview & { removedKey: string }> {
  if (keptId === removedId) throw new UserError('escolha outro aluno: os dois cadastros são o mesmo', 422, 'same_student');
  const kept = await getStudent(db, keptId);
  const removed = await getStudent(db, removedId).catch((err) => {
    if (err instanceof UserError && err.status === 404) throw new UserError('o aluno a mesclar não foi encontrado', 404, 'not_found');
    throw err;
  });
  const [{ name_key: removedKey }] = await db.query<{ name_key: string }>('select name_key from public.students where id = $1', [
    removedId,
  ]);
  const [{ moving }] = await db.query<{ moving: number }>(
    'select count(*)::int as moving from public.certificates where student_id = $1',
    [removedId]
  );
  // Another student (deleted ones count: the row exists) still carries the name?
  const [{ others }] = await db.query<{ others: number }>(
    'select count(*)::int as others from public.students where name_key = $1 and id <> $2',
    [removedKey, removedId]
  );
  return {
    kept,
    removed,
    moving,
    conflicts: await conflicts(db, keptId, removedId),
    newAliases: [...(others === 0 ? [removed.name] : []), ...removed.aliases],
    aliasSkipped:
      others === 0
        ? null
        : `outro cadastro ainda tem o nome "${removed.name}" — as próximas importações com esse nome vão perguntar qual aluno é`,
    filled: ATTRIBUTES.filter((a) => !kept[a.field] && removed[a.field]).map((a) => a.label),
    removedKey,
  };
}

export async function mergePreview(db: Db, keptId: string, removedId: string): Promise<MergePreview> {
  const { removedKey: _, ...result } = await preview(db, keptId, removedId);
  return result;
}

/** POST /api/students/:id/merge { studentId } — `:id` stays, `studentId` is removed. */
export async function mergeStudents(db: Db, user: AuthUser, keptId: string, body: unknown): Promise<StudentView> {
  const removedId = new Input(body).id('studentId', 'o aluno a mesclar', { required: true })!;
  return db.tx(async (tx) => {
    // Lock both, always in the same order (two merges at once don't deadlock).
    await tx.query('select id from public.students where id in ($1, $2) order by id for update', [keptId, removedId]);
    const plan = await preview(tx, keptId, removedId);
    if (plan.conflicts.length > 0) {
      const list = plan.conflicts.map((c) => `${c.courseName} · ${c.editionName}`).join('; ');
      throw new UserError(
        `os dois têm certificado ativo na mesma edição (${list}): cancele um deles antes de mesclar`,
        409,
        'merge_conflict',
        { conflicts: plan.conflicts }
      );
    }

    // Certificates frozen by a batch may change student only inside this transaction.
    await tx.query("select set_config('app.student_merge', $1, true)", [`${removedId}>${keptId}`]);
    const moved = await tx.query<{ id: string }>(
      'update public.certificates set student_id = $2 where student_id = $1 returning id',
      [removedId, keptId]
    );
    await tx.query("select set_config('app.student_merge', '', true)");
    await tx.query('update public.student_aliases set student_id = $2 where student_id = $1', [removedId, keptId]);

    const fill = ATTRIBUTES.filter((a) => !plan.kept[a.field] && plan.removed[a.field]);
    if (fill.length > 0) {
      await tx.query(
        `update public.students k
            set ${fill.map((a) => `${a.column} = r.${a.column}`).join(', ')}
           from public.students r
          where k.id = $1 and r.id = $2`,
        [keptId, removedId]
      );
    }

    await tx.query(
      `insert into public.student_merges
         (kept_student_id, removed_student_id, removed_name_key, removed_name, removed_email, moved_certificates, merged_by)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [keptId, removedId, plan.removedKey, plan.removed.name, plan.removed.email, moved.length, user.id]
    );
    await tx.query('delete from public.students where id = $1', [removedId]);
    if (!plan.aliasSkipped) {
      await tx.query('insert into public.student_aliases (name_key, student_id) values ($1, $2) on conflict do nothing', [
        plan.removedKey,
        keptId,
      ]);
    }

    const details = {
      kept: { id: keptId, name: plan.kept.name },
      removed: { id: removedId, name: plan.removed.name, email: plan.removed.email },
      movedCertificates: moved.length,
      aliases: plan.aliasSkipped ? plan.removed.aliases : plan.newAliases,
      filled: plan.filled,
    };
    await audit(tx, user, 'student.merge', 'student', keptId, details);
    await audit(tx, user, 'student.merged_into', 'student', removedId, details);
    for (const c of moved) {
      await audit(tx, user, 'certificate.move_student', 'certificate', c.id, { from: removedId, to: keptId, fromName: plan.removed.name });
    }
    return getStudent(tx, keptId);
  });
}
