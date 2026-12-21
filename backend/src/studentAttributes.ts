// studentAttributes.ts
// Optional student attributes (docs/cursos-alunos-dashboards/design.md §5.1):
// city, state (UF), phone, birth date, gender and education level.
//
// Each parser takes what a person typed (in the student form or, from M5
// on, a spreadsheet cell) and returns the stored value:
//   { value: X }            recognized (null = empty)
//   { value: null, invalid } not recognized — the form refuses it; the
//                            import keeps it empty and warns.
// Values already in the stored form (enum values, "MG") are accepted too.

import { formatPersonName } from './nameNormalizer';
import { isoDate } from './catalog/input';

export type Parsed<T> = { value: T | null; invalid?: false } | { value: null; invalid: true };

export const GENDERS = ['female', 'male', 'non_binary', 'other', 'not_informed'] as const;
export type Gender = (typeof GENDERS)[number];

export const EDUCATION_LEVELS = [
  'elementary_incomplete',
  'elementary',
  'high_school_incomplete',
  'high_school',
  'higher_incomplete',
  'higher',
  'postgraduate',
] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

const ok = <T>(value: T | null): Parsed<T> => ({ value });
const invalid = <T>(): Parsed<T> => ({ value: null, invalid: true });

/** Lowercase, no accents, only letters/digits separated by single spaces. */
export function key(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function blank(raw: unknown): boolean {
  return raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '');
}

// ---------------------------------------------------------------------

export function parseCity(raw: unknown): Parsed<string> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string') return invalid();
  const city = formatPersonName(raw);
  return city ? ok(city.slice(0, 120)) : invalid();
}

const STATES: Record<string, string> = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE',
  'distrito federal': 'DF', 'espirito santo': 'ES', goias: 'GO', maranhao: 'MA',
  'mato grosso': 'MT', 'mato grosso do sul': 'MS', 'minas gerais': 'MG', para: 'PA',
  paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};
const STATE_CODES = new Set(Object.values(STATES));

export function parseState(raw: unknown): Parsed<string> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string') return invalid();
  const k = key(raw);
  const code = k.toUpperCase();
  if (STATE_CODES.has(code)) return ok(code);
  return STATES[k] ? ok(STATES[k]) : invalid();
}

/** Only digits; 8 to 13 of them (with or without area and country code). */
export function parsePhone(raw: unknown): Parsed<string> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string' && typeof raw !== 'number') return invalid();
  const digits = String(raw).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 13 ? ok(digits) : invalid();
}

/** YYYY-MM-DD or DD/MM/YYYY, between 1900 and today. */
export function parseBirthDate(raw: unknown, today = new Date()): Parsed<string> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string') return invalid();
  const text = raw.trim();
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const iso = br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}` : text;
  const date = isoDate(iso);
  if (!date) return invalid();
  const todayIso = today.toISOString().slice(0, 10);
  return date >= '1900-01-01' && date <= todayIso ? ok(date) : invalid();
}

const GENDER_WORDS: Record<string, Gender> = {
  feminino: 'female', f: 'female', mulher: 'female', fem: 'female',
  masculino: 'male', m: 'male', homem: 'male', masc: 'male',
  'nao binario': 'non_binary', 'nao binaria': 'non_binary', 'nao binarie': 'non_binary', 'nao-binario': 'non_binary',
  outro: 'other', outra: 'other', outros: 'other',
  'prefiro nao informar': 'not_informed', 'prefiro nao dizer': 'not_informed', 'nao informado': 'not_informed',
  'nao informar': 'not_informed',
};

export function parseGender(raw: unknown): Parsed<Gender> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string') return invalid();
  if ((GENDERS as readonly string[]).includes(raw)) return ok(raw as Gender);
  const k = key(raw);
  return GENDER_WORDS[k] ? ok(GENDER_WORDS[k]) : invalid();
}

/** Ordered: the first rule whose words all appear wins (so "incompleto" is checked first). */
const EDUCATION_RULES: [string[], EducationLevel][] = [
  // Pós incompleta = já tem o superior.
  [['pos', 'incomplet'], 'higher'],
  [['pos', 'cursando'], 'higher'],
  [['pos'], 'postgraduate'],
  [['especializacao'], 'postgraduate'],
  [['mba'], 'postgraduate'],
  [['mestrado'], 'postgraduate'],
  [['doutorado'], 'postgraduate'],
  [['fundamental', 'incomplet'], 'elementary_incomplete'],
  [['medio', 'incomplet'], 'high_school_incomplete'],
  [['medio', 'cursando'], 'high_school_incomplete'],
  [['superior', 'incomplet'], 'higher_incomplete'],
  [['graduacao', 'incomplet'], 'higher_incomplete'],
  [['graduacao', 'cursando'], 'higher_incomplete'],
  [['superior', 'cursando'], 'higher_incomplete'],
  [['fundamental'], 'elementary'],
  // Ensino técnico de nível médio (o schema não tem um nível próprio).
  [['tecnico'], 'high_school'],
  [['medio'], 'high_school'],
  [['superior'], 'higher'],
  [['graduacao'], 'higher'],
  [['graduado'], 'higher'],
];

export function parseEducationLevel(raw: unknown): Parsed<EducationLevel> {
  if (blank(raw)) return ok(null);
  if (typeof raw !== 'string') return invalid();
  if ((EDUCATION_LEVELS as readonly string[]).includes(raw)) return ok(raw as EducationLevel);
  const words = key(raw).split(' ');
  for (const [needles, level] of EDUCATION_RULES) {
    if (needles.every((needle) => words.some((word) => word.startsWith(needle)))) return ok(level);
  }
  return invalid();
}
