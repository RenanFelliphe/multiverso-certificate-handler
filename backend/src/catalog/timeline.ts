// catalog/timeline.ts
// Timeline of a student (docs/cursos-alunos-dashboards/design.md §5): the
// events of the audit log about the student and its certificates, plus the
// imports and signing batches its certificates went through. Newest first.

import type { Db } from '../db';
import { UserError } from '../errors';
import { certificateEvents, type HistoryEvent } from '../certificates/service';

export interface TimelineEvent extends HistoryEvent {
  certificateId: string | null;
}

const STUDENT_LABELS: Record<string, string> = {
  'student.update': 'Dados corrigidos',
  'student.merge': 'Cadastro mesclado',
  'student.merged_into': 'Cadastro mesclado (removido)',
  'student.delete': 'Excluído',
  'student.restore': 'Restaurado',
};

function studentLabel(action: string, details: Record<string, unknown>): string {
  if (action === 'student.merge') {
    const removed = details.removed as { name?: string } | undefined;
    return removed?.name ? `Mesclado com "${removed.name}"` : STUDENT_LABELS[action];
  }
  return STUDENT_LABELS[action] ?? action;
}

export async function studentTimeline(db: Db, studentId: string): Promise<TimelineEvent[]> {
  const [student] = await db.query<{ created_at: Date | string }>(
    'select created_at from public.students where id = $1 and deleted_at is null',
    [studentId]
  );
  if (!student) throw new UserError('aluno não encontrado', 404, 'not_found');

  // The student itself and the students merged into it (their audit entries came along).
  const merged = await db.query<{ removed_student_id: string | null }>(
    'select removed_student_id from public.student_merges where kept_student_id = $1 and removed_student_id is not null',
    [studentId]
  );
  const studentIds = [studentId, ...merged.map((m) => m.removed_student_id!)];
  const audits = await db.query<{
    entity_id: string;
    action: string;
    details: Record<string, unknown> | string;
    created_at: Date | string;
    by: string | null;
  }>(
    `select a.entity_id, a.action, a.details, a.created_at, p.full_name as by
       from public.audit_log a left join public.profiles p on p.id = a.actor_id
      where a.entity = 'student' and a.entity_id in (select x from jsonb_array_elements_text($1::jsonb) x)
        and not (a.action = 'student.merged_into')`,
    [JSON.stringify(studentIds)]
  );

  const certificates = await db.query<{ id: string }>(
    `select v.id from public.certificates_overview v where v.student_id = $1 and not v.hidden_by_deletion`,
    [studentId]
  );
  const events: TimelineEvent[] = (await certificateEvents(db, certificates.map((c) => c.id))).filter(
    (e) => e.action !== 'certificate.move_student'
  );

  for (const a of audits) {
    const details = typeof a.details === 'string' ? (JSON.parse(a.details) as Record<string, unknown>) : a.details;
    events.push({
      certificateId: null,
      at: a.created_at instanceof Date ? a.created_at.toISOString() : String(a.created_at),
      action: a.action,
      label: studentLabel(a.action, details),
      by: a.by,
      // LGPD: what changed in phone and birth date is already masked in the log.
      details,
      link: null,
    });
  }
  return events.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0)).slice(0, 500);
}
