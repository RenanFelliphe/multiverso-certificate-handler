// imports/commit.ts
// Confirms an import (docs/banco-de-dados/design.md §12.1, step 3): the
// same file and choices are analyzed again and, only when nothing is in
// review or undecided, in ONE transaction:
//   - creates `imports` (with the selection applied: rule, ignored rows,
//     manual decisions, who didn't receive and why);
//   - creates or updates `students` (name, e-mail and the attributes that
//     came filled — an empty cell never erases a stored value);
//   - creates `certificates` pending, with the whole spreadsheet row in
//     `source_data`;
//   - saves the rule in the course(s), when asked; audits.
// A certificate created meanwhile by another import (same student and
// edition) is skipped and reported, not a 500.

import type { AuthUser } from '../auth';
import { audit } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { ResourceLoader } from '../templates/resources';
import { analyzeImport, sourceData, type AnalyzedRow, type ImportAnalysis, type ImportOptions } from './analyze';
import { ruleColumns } from './rules';

export interface ImportResult {
  importId: string;
  created: number;
  /** Rows that lost a race with another import. */
  skipped: { line: number; name: string; reason: string }[];
  newStudents: number;
  notReceived: number;
  editions: { courseId: string; courseName: string; editionId: string; editionName: string; created: number }[];
  ruleSaved: boolean;
}

const ATTRIBUTE_COLUMNS: Record<string, { column: string; cast: string }> = {
  city: { column: 'city', cast: '' },
  state: { column: 'state', cast: '' },
  phone: { column: 'phone', cast: '' },
  birthDate: { column: 'birth_date', cast: '::date' },
  gender: { column: 'gender', cast: '::public.gender' },
  educationLevel: { column: 'education_level', cast: '::public.education_level' },
};

async function upsertStudent(tx: Db, row: AnalyzedRow): Promise<{ id: string; created: boolean }> {
  const resolution = row.student!;
  const { data } = row;
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown, cast = '') => {
    params.push(value);
    sets.push(`${column} = $${params.length + 1}${cast}`);
  };
  if (data.email) set('email', data.email);
  for (const [field, value] of Object.entries(data.attributes)) {
    const target = ATTRIBUTE_COLUMNS[field];
    if (target && value !== undefined) set(target.column, value, target.cast);
  }

  if (resolution.kind === 'existing') {
    // Found by its own name: keep the name in the latest spelling. Found
    // by an alias (merged student): the stored name stays.
    if (resolution.via !== 'alias' && data.name) set('name', data.name);
    if (sets.length > 0) {
      await tx.query(`update public.students set ${sets.join(', ')} where id = $1`, [resolution.id, ...params]);
    }
    return { id: resolution.id, created: false };
  }

  // New student: next homonym number for the name (deleted students count,
  // their numbers aren't reused).
  const [{ next }] = await tx.query<{ next: number }>(
    'select coalesce(max(homonym_seq), 0)::int + 1 as next from public.students where name_key = $1',
    [data.nameKey]
  );
  const columns = ['name', 'name_key', 'homonym_seq'];
  const values: unknown[] = [data.name, data.nameKey, next];
  const casts = ['', '', ''];
  if (data.email) {
    columns.push('email');
    values.push(data.email);
    casts.push('');
  }
  for (const [field, value] of Object.entries(data.attributes)) {
    const target = ATTRIBUTE_COLUMNS[field];
    if (!target || value === undefined) continue;
    columns.push(target.column);
    values.push(value);
    casts.push(target.cast);
  }
  const [{ id }] = await tx.query<{ id: string }>(
    `insert into public.students (${columns.join(', ')})
     values (${values.map((_, i) => `$${i + 1}${casts[i]}`).join(', ')}) returning id`,
    values
  );
  return { id, created: true };
}

export async function commitImport(
  db: Db,
  user: AuthUser,
  file: { buffer: Buffer; fileName: string },
  options: ImportOptions,
  resources?: ResourceLoader
): Promise<ImportResult> {
  const analysis: ImportAnalysis = await analyzeImport(db, file, options, resources);
  if (!analysis.canImport) {
    throw new UserError(`a importação ainda não pode ser feita: ${analysis.blockers.join('; ')}`, 409, 'not_ready');
  }
  const receiving = analysis.rows.filter((r) => r.status === 'receive');
  const notReceived = analysis.rows.filter((r) => r.status === 'reject');
  const columns = analysis.columns.map((c) => c.name);

  return db.tx(async (tx) => {
    // The editions can't close while the import is written.
    const editionIds = [...new Set(receiving.map((r) => r.data.editionId!))];
    const locked = await tx.query<{ id: string; status: string }>(
      `select id, status from public.editions
        where id in (select x::uuid from jsonb_array_elements_text($1::jsonb) x) and deleted_at is null for update`,
      [JSON.stringify(editionIds)]
    );
    if (locked.length !== editionIds.length || locked.some((e) => e.status !== 'open')) {
      throw new UserError('uma das edições foi encerrada ou excluída enquanto você conferia — analise de novo', 409, 'edition_changed');
    }

    const selection = {
      rule: analysis.rule,
      ruleText: analysis.ruleText,
      headerRow: analysis.headerRow,
      dateOrder: analysis.dateOrder,
      duplicates: analysis.duplicates,
      ignored: analysis.rows.filter((r) => r.status === 'ignored').map((r) => r.line),
      manual: analysis.rows
        .filter((r) => r.manual)
        .map((r) => ({ line: r.line, decision: r.manual, rule: r.ruleOutcome, name: r.data.name })),
      notReceived: notReceived.map((r) => ({ line: r.line, name: r.data.name, reason: r.reason ?? '' })),
    };
    const [{ id: importId }] = await tx.query<{ id: string }>(
      `insert into public.imports (file_name, imported_by, total_rows, rejected_rows, rejected, file_format, sheet_name, selection)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb) returning id`,
      [
        file.fileName.slice(0, 255),
        user.id,
        analysis.counts.total,
        notReceived.length,
        JSON.stringify(notReceived.map((r) => ({ line: r.line, reason: r.reason ?? '' }))),
        analysis.format,
        analysis.sheet,
        JSON.stringify(selection),
      ]
    );

    let created = 0;
    let newStudents = 0;
    const skipped: ImportResult['skipped'] = [];
    const perEdition = new Map<string, number>();
    for (const row of receiving) {
      const student = await upsertStudent(tx, row);
      if (student.created) newStudents += 1;
      const inserted = await tx.query<{ id: string }>(
        `insert into public.certificates
           (student_id, course_id, edition_id, import_id, completion_date, hours_override, source_data, created_by)
         values ($1, $2, $3, $4, $5::date, $6, $7::jsonb, $8)
         on conflict (student_id, edition_id) where status <> 'canceled' do nothing
         returning id`,
        [
          student.id,
          row.data.courseId,
          row.data.editionId,
          importId,
          row.data.completionDate,
          row.data.hoursOverride,
          JSON.stringify(sourceData(columns, row)),
          user.id,
        ]
      );
      if (inserted.length === 0) {
        skipped.push({ line: row.line, name: row.data.name, reason: 'já tem certificado nesta edição (outra importação ao mesmo tempo)' });
        continue;
      }
      created += 1;
      perEdition.set(row.data.editionId!, (perEdition.get(row.data.editionId!) ?? 0) + 1);
    }

    await tx.query('update public.imports set accepted_rows = $2 where id = $1', [importId, created]);

    // Saved rule: every course of the import gets the rule used (no rule
    // = the saved one is removed). Only changes are audited.
    let ruleSaved = false;
    const courseIds = [...new Set(analysis.courses.map((c) => c.course?.id).filter((id): id is string => !!id))];
    if (options.saveRule && (analysis.ruleSource === 'request' || analysis.ruleSource === 'saved')) {
      for (const courseId of courseIds) {
        const [current] = await tx.query<{ rule: unknown }>(
          'select rule from public.course_selection_rules where course_id = $1',
          [courseId]
        );
        const next = analysis.rule;
        if (JSON.stringify(current?.rule ?? null) === JSON.stringify(next)) continue;
        if (next) {
          await tx.query(
            `insert into public.course_selection_rules (course_id, rule, headers, updated_by)
             values ($1, $2::jsonb, array(select jsonb_array_elements_text($3::jsonb)), $4)
             on conflict (course_id) do update set rule = excluded.rule, headers = excluded.headers, updated_by = excluded.updated_by`,
            [courseId, JSON.stringify(next), JSON.stringify(ruleColumns(next)), user.id]
          );
        } else {
          await tx.query('delete from public.course_selection_rules where course_id = $1', [courseId]);
        }
        await audit(tx, user, 'course.selection_rule', 'course', courseId, {
          from: current?.rule ?? null,
          to: next,
          ruleText: analysis.ruleText,
        });
        ruleSaved = true;
      }
    }

    const editions = analysis.courses
      .filter((c) => c.course && c.edition && perEdition.has(c.edition.id))
      .map((c) => ({
        courseId: c.course!.id,
        courseName: c.course!.name,
        editionId: c.edition!.id,
        editionName: c.edition!.name,
        created: perEdition.get(c.edition!.id) ?? 0,
      }));

    await audit(tx, user, 'import.create', 'import', importId, {
      fileName: file.fileName,
      total: analysis.counts.total,
      created,
      notReceived: notReceived.length,
      ignored: analysis.counts.ignored,
      manual: selection.manual.length,
      newStudents,
      skipped: skipped.length,
      editions: editions.map((e) => ({ editionId: e.editionId, created: e.created })),
    });

    return { importId, created, skipped, newStudents, notReceived: notReceived.length, editions, ruleSaved };
  });
}
