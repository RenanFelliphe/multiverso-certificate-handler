// imports/fields.ts
// Which column feeds which field of the certificate and of the student.
// Headers are recognized by synonyms, without accents or case
// (docs/cursos-alunos-dashboards/design.md §5.1); the person can change
// the mapping on the import screen. Only these fields are deduced: the
// approval criterion never is (§12).

import { textKey } from './values';

export const FIELDS = [
  'name',
  'email',
  'course',
  'hours',
  'completionDate',
  'city',
  'state',
  'phone',
  'birthDate',
  'gender',
  'educationLevel',
] as const;
export type Field = (typeof FIELDS)[number];

export const FIELD_LABELS: Record<Field, string> = {
  name: 'Nome',
  email: 'E-mail',
  course: 'Curso',
  hours: 'Carga horária',
  completionDate: 'Data de conclusão',
  city: 'Cidade',
  state: 'UF',
  phone: 'Telefone',
  birthDate: 'Nascimento',
  gender: 'Gênero',
  educationLevel: 'Escolaridade',
};

/** Headers (as `textKey`) accepted for each field. */
const SYNONYMS: Record<Field, string[]> = {
  name: ['nome', 'nome completo', 'aluno', 'aluna', 'nome do aluno', 'nome da aluna', 'nome do participante', 'participante', 'name', 'full name', 'nome completo do aluno'],
  email: ['email', 'e mail', 'endereco de email', 'endereco de e mail', 'email address', 'mail', 'correio eletronico'],
  course: ['curso', 'nome do curso', 'treinamento', 'course'],
  hours: ['carga horaria', 'carga', 'ch', 'horas', 'carga hora', 'horaria de carga', 'carga horaria h'],
  completionDate: ['data de conclusao', 'data conclusao', 'data', 'conclusao', 'data de finalizacao', 'data finalizacao', 'hora de conclusao', 'completion time', 'data de termino'],
  city: ['cidade', 'municipio', 'cidade onde mora', 'cidade de residencia'],
  state: ['uf', 'estado'],
  phone: ['telefone', 'celular', 'whatsapp', 'telefone celular', 'fone', 'telefone whatsapp'],
  birthDate: ['data de nascimento', 'nascimento', 'data nascimento', 'dt nascimento'],
  gender: ['genero', 'sexo'],
  educationLevel: ['escolaridade', 'formacao', 'grau de escolaridade', 'nivel de escolaridade'],
};

const LOOKUP = new Map<string, Field>();
for (const field of FIELDS) for (const s of SYNONYMS[field]) LOOKUP.set(s, field);

export type Mapping = Record<Field, number | null>;

/** Field of a header, or null. */
export function fieldOfHeader(header: string): Field | null {
  return LOOKUP.get(textKey(header)) ?? null;
}

/**
 * Column of each field: the first column whose header is a synonym,
 * unless `overrides` names another column (by header) or none (null).
 */
export function mapColumns(columns: string[], overrides: Partial<Record<Field, string | null>> = {}): Mapping {
  const mapping = Object.fromEntries(FIELDS.map((f) => [f, null])) as Mapping;
  columns.forEach((header, index) => {
    const field = fieldOfHeader(header);
    if (field && mapping[field] === null) mapping[field] = index;
  });
  const byKey = new Map(columns.map((c, i) => [textKey(c), i]));
  for (const field of FIELDS) {
    if (!(field in overrides)) continue;
    const wanted = overrides[field];
    mapping[field] = wanted === null || wanted === undefined ? null : (byKey.get(textKey(wanted)) ?? null);
  }
  return mapping;
}

/** "8" · "8h" · "8 horas" · "8,5 h" · "08:00" → hours. */
export function parseHoursText(raw: string): number | null {
  const t = raw.trim().toLowerCase().replace(',', '.').replace(/\s+/g, ' ');
  const hm = /^(\d{1,3}):(\d{2})$/.exec(t);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  const m = /^(\d+(?:\.\d+)?)\s*(h|hs|hr|hrs|hora|horas|h\.)?$/.exec(t);
  if (!m) return null;
  const value = Number(m[1]);
  return Number.isFinite(value) && value > 0 && value < 10000 ? value : null;
}
