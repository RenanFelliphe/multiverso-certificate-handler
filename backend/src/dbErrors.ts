// dbErrors.ts
// Turns database errors into messages for the user. The rules live in the
// schema (unique indexes, triggers); here they get a readable answer
// instead of a 500.

import { UserError } from './errors';

interface PgErrorLike {
  code?: string;
  message?: string;
  constraint_name?: string; // postgres (driver)
  constraint?: string; // PGlite / node-postgres
}

/** Known constraints → message. */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  certificates_one_active_per_student_edition: 'o aluno já tem um certificado ativo nesta edição',
  certificates_one_active_per_student_course: 'o aluno já tem um certificado ativo neste curso',
  certificates_registration_unique: 'número de registro já usado neste curso e ano',
  certificates_batch_page_unique: 'a página do lote já pertence a outro certificado',
  courses_name_key_active: 'já existe um curso com esse nome',
  editions_name_active: 'já existe uma edição com esse nome neste curso',
  students_name_key_homonym_unique: 'já existe um aluno com esse nome (use o homônimo seguinte)',
  tool_presets_name_unique: 'já existe uma predefinição com esse nome',
  course_sources_name_key_key: 'já existe uma origem com esse nome',
  programs_name_key_key: 'já existe um programa com esse nome',
  subject_areas_name_key_key: 'já existe uma área com esse nome',
  logo_groups_name_unique: 'já existe um grupo de logos com esse nome',
};

function isPgError(err: unknown): err is PgErrorLike {
  return typeof err === 'object' && err !== null && typeof (err as PgErrorLike).code === 'string';
}

/** The user-facing version of a database error, or null when it isn't one we know. */
export function translateDbError(err: unknown): UserError | null {
  if (!isPgError(err)) return null;
  const constraint = err.constraint_name ?? err.constraint;
  switch (err.code) {
    // raise exception in the triggers: their message is already written for people.
    case 'P0001':
      return new UserError(err.message ?? 'operação recusada pelo banco', 409, 'rule_violation');
    case '23505':
      return new UserError(
        (constraint && CONSTRAINT_MESSAGES[constraint]) ?? 'esse registro já existe',
        409,
        'duplicate'
      );
    case '23503':
      return new UserError('o item está ligado a outro registro e não pode ser alterado assim', 409, 'in_use');
    case '23514':
      return new UserError(
        `dados inválidos${constraint ? ` (regra ${constraint})` : ''}`,
        422,
        'check_violation'
      );
    case '23502':
      return new UserError('campo obrigatório ausente', 422, 'not_null');
    case '22P02':
      return new UserError('identificador ou valor em formato inválido', 400, 'invalid_input');
    default:
      return null;
  }
}
