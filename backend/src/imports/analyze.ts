// imports/analyze.ts
// Reads an uploaded spreadsheet and says, row by row, what the import
// would do — without writing anything
// (docs/banco-de-dados/design.md §12.1, docs/cursos-alunos-dashboards/design.md §2 and §12).
//
// Steps, for every row that isn't ignored:
//   1. certificate data: name, course (must exist), edition (chosen per
//      course, open), hours (course default when absent), completion
//      date (edition end when absent), e-mail and optional attributes;
//   2. the selection rule → receive / reject / review, with the reason;
//   3. fixed checks, after the rule: unreadable certificate data → review;
//      a manual decision overrides the rule (never the checks); already
//      has a certificate in this edition → reject; duplicate rows (same
//      e-mail, or same name without e-mail, in the same edition) → keep
//      the last, the first, or send all to review;
//   4. student: found by treated name or by an alias of a merged student;
//      homonyms (same name with another e-mail, or several students with
//      the name) need a choice; a deleted student isn't reused;
//   5. hours different from the course default need a choice (default or
//      the spreadsheet's, stored as hours_override);
//   6. the template (docs/templates/plano-implementacao.md, T10): the
//      edition's (or the course's) published template is required; the
//      columns its variables use must exist; every row that receives is
//      laid out like the certificate will be — empty variable without a
//      default or text that doesn't fit → review, with the reason.
//
// The import (commit.ts) runs this again on the same file and options,
// and only proceeds when nothing is left in review or undecided.

import { headerKey, requiredColumns, resolveVariables } from '@certificados/template-engine';
import { prepareCertificate } from '../templates/render';
import type { ResourceLoader, TemplateResources } from '../templates/resources';
import { editionTemplates } from '../templates/service';
import { systemValuesOf } from '../templates/systemValues';
import type { Db } from '../db';
import { UserError } from '../errors';
import { courseKey, formatPersonName, nameKey } from '../nameNormalizer';
import {
  parseBirthDate,
  parseCity,
  parseEducationLevel,
  parseGender,
  parsePhone,
  parseState,
  type Parsed,
} from '../studentAttributes';
import { isUuid } from '../catalog/input';
import { FIELD_LABELS, FIELDS, mapColumns, parseHoursText, type Field, type Mapping } from './fields';
import { describeRule, evaluateRule, parseRule, ruleColumns, type Outcome, type SelectionRule } from './rules';
import { buildTable, readGrid, type SheetFormat, type Table } from './sheet';
import {
  detectColumnType,
  detectDateOrder,
  EMPTY_MARKERS,
  formatNumber,
  isEmpty,
  readDate,
  readNumber,
  readValueLabel,
  textKey,
  type Cell,
  type ColumnType,
  type DateOrder,
} from './values';

// ---------------------------------------------------------------------
// Options (what the person chose on the screen)
// ---------------------------------------------------------------------

export type DuplicatePolicy = 'keep_last' | 'keep_first' | 'review';

export interface ImportOptions {
  sheet: string | null;
  headerRow: number | null;
  /** Order of ambiguous text dates (05/11/2026): day/month or month/day. */
  dateOrder: DateOrder | null;
  /** Column (header) of a field, overriding the detection; null = none. */
  mapping: Partial<Record<Field, string | null>>;
  /** Course of every row, when the spreadsheet has no course column. */
  courseId: string | null;
  /** courseId → editionId */
  editions: Record<string, string>;
  /** undefined = the rule saved in the course; null = no rule. */
  rule: SelectionRule | null | undefined;
  ignoredRows: number[];
  /** line → manual decision (overrides the rule). */
  overrides: Record<number, 'receive' | 'reject'>;
  duplicates: DuplicatePolicy;
  /** line → existing student id, or "new" (homonyms). */
  students: Record<number, string>;
  /** line → hours to print when the spreadsheet's differ from the default. */
  hours: Record<number, 'default' | 'file'>;
  /** Save the rule in the course(s) of the import. */
  saveRule: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function lineMap<T extends string>(value: unknown, allowed: (v: unknown) => v is T, label: string): Record<number, T> {
  if (value === undefined || value === null) return {};
  if (!isObject(value)) throw new UserError(`${label}: formato inválido`, 422, 'invalid_options');
  const out: Record<number, T> = {};
  for (const [k, v] of Object.entries(value)) {
    const line = Number(k);
    if (!Number.isInteger(line) || line < 1) throw new UserError(`${label}: linha inválida`, 422, 'invalid_options');
    if (!allowed(v)) throw new UserError(`${label}: valor inválido na linha ${line}`, 422, 'invalid_options');
    out[line] = v;
  }
  return out;
}

export function parseOptions(value: unknown): ImportOptions {
  const o = isObject(value) ? value : {};
  const headerRow = o.headerRow === undefined || o.headerRow === null ? null : Number(o.headerRow);
  if (headerRow !== null && (!Number.isInteger(headerRow) || headerRow < 1)) {
    throw new UserError('linha do cabeçalho inválida', 422, 'invalid_options');
  }
  const mapping: Partial<Record<Field, string | null>> = {};
  if (isObject(o.mapping)) {
    for (const field of FIELDS) {
      if (!(field in o.mapping)) continue;
      const v = o.mapping[field];
      if (v !== null && typeof v !== 'string') throw new UserError('mapeamento de colunas inválido', 422, 'invalid_options');
      mapping[field] = v as string | null;
    }
  }
  const editions: Record<string, string> = {};
  if (isObject(o.editions)) {
    for (const [course, edition] of Object.entries(o.editions)) {
      if (!isUuid(course) || !isUuid(edition)) throw new UserError('edição escolhida inválida', 422, 'invalid_options');
      editions[course] = edition;
    }
  }
  const ignored = Array.isArray(o.ignoredRows) ? o.ignoredRows : [];
  if (ignored.some((n) => !Number.isInteger(n) || (n as number) < 1)) {
    throw new UserError('linhas ignoradas inválidas', 422, 'invalid_options');
  }
  const duplicates = o.duplicates ?? 'keep_last';
  if (duplicates !== 'keep_last' && duplicates !== 'keep_first' && duplicates !== 'review') {
    throw new UserError('escolha o que fazer com linhas duplicadas', 422, 'invalid_options');
  }
  const dateOrder = o.dateOrder ?? null;
  if (dateOrder !== null && dateOrder !== 'dmy' && dateOrder !== 'mdy') {
    throw new UserError('formato de data inválido', 422, 'invalid_options');
  }
  const courseId = o.courseId ?? null;
  if (courseId !== null && !isUuid(courseId)) throw new UserError('curso escolhido inválido', 422, 'invalid_options');
  return {
    sheet: typeof o.sheet === 'string' ? o.sheet : null,
    headerRow,
    dateOrder,
    mapping,
    courseId,
    editions,
    rule: 'rule' in o ? parseRule(o.rule) : undefined,
    ignoredRows: ignored as number[],
    overrides: lineMap(o.overrides, (v): v is 'receive' | 'reject' => v === 'receive' || v === 'reject', 'decisões manuais'),
    duplicates,
    students: lineMap(o.students, (v): v is string => v === 'new' || isUuid(v), 'escolha de aluno'),
    hours: lineMap(o.hours, (v): v is 'default' | 'file' => v === 'default' || v === 'file', 'carga horária'),
    saveRule: o.saveRule !== false,
  };
}

// ---------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------

export interface ColumnInfo {
  index: number;
  name: string;
  type: ColumnType;
  /** Field this column feeds, if any. */
  field: Field | null;
  dateOrder: DateOrder | null;
  /** Distinct values with counts (option/text columns, at most 40). */
  values: { value: string; count: number }[];
}

export interface EditionOption {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: 'open' | 'closed';
}

export interface CourseInFile {
  /** courseKey of the value in the file ('' for the course chosen when there's no column). */
  key: string;
  /** As written in the file. */
  label: string;
  rows: number;
  course: { id: string; name: string; defaultHours: number; active: boolean } | null;
  suggestion: { id: string; name: string } | null;
  editions: EditionOption[];
  edition: EditionOption | null;
  problem: string | null;
  /** Template the chosen edition prints with (version null = never published). */
  template: { id: string; name: string; version: number | null } | null;
  /** Spreadsheet columns the template's variables read. */
  requiredColumns: { variable: string; column: string; optional: boolean; present: boolean }[];
}

export interface Candidate {
  id: string;
  name: string;
  email: string | null;
  city: string | null;
  state: string | null;
  homonymSeq: number;
  courses: string[];
}

export type StudentResolution =
  | { kind: 'new'; homonymOf: number }
  | { kind: 'existing'; id: string; name: string; via: 'name' | 'alias' | 'choice' }
  | { kind: 'choose'; candidates: Candidate[]; why: string };

export interface RowData {
  name: string;
  nameKey: string;
  email: string | null;
  courseId: string | null;
  courseName: string | null;
  editionId: string | null;
  editionName: string | null;
  defaultHours: number | null;
  fileHours: number | null;
  /** Hours that will be stored as hours_override (null = course default). */
  hoursOverride: number | null;
  completionDate: string | null;
  completionDateFrom: 'file' | 'edition' | null;
  attributes: Partial<Record<'city' | 'state' | 'phone' | 'birthDate' | 'gender' | 'educationLevel', string>>;
}

export interface AnalyzedRow {
  line: number;
  cells: string[];
  /** Value as read, per column, when it differs from what is shown. */
  read: (string | null)[];
  status: Outcome | 'ignored';
  /** Why it doesn't receive / is in review. */
  reason: string | null;
  /** What decided: the rule, a manual choice or a fixed check. */
  decidedBy: 'rule' | 'manual' | 'check' | null;
  ruleOutcome: Outcome | null;
  manual: 'receive' | 'reject' | null;
  data: RowData;
  student: StudentResolution | null;
  /** Students with the same name when it needs (or needed) a choice. */
  homonyms: Candidate[];
  /** Has a certificate of the course in another edition. */
  redo: string | null;
  /** Choices still missing for a row that receives. */
  pending: ('student' | 'hours')[];
  warnings: string[];
}

export interface ImportAnalysis {
  fileName: string;
  format: SheetFormat;
  sheets: string[];
  sheet: string | null;
  headerRow: number;
  headerRowDetected: number;
  emptyRowsSkipped: number;
  emptyMarkers: string[];
  columns: ColumnInfo[];
  mapping: Record<Field, string | null>;
  fieldLabels: Record<Field, string>;
  /** Columns with text dates whose order can't be told (choose dateOrder). */
  ambiguousDateColumns: string[];
  dateOrder: DateOrder | null;
  courseColumn: boolean;
  courses: CourseInFile[];
  rule: SelectionRule | null;
  ruleSource: 'request' | 'saved' | 'none';
  ruleSavedIn: { courseId: string; courseName: string; updatedAt: string } | null;
  ruleText: string;
  /** Columns the rule uses that aren't in this spreadsheet (relink them). */
  ruleMissingColumns: string[];
  duplicates: DuplicatePolicy;
  rows: AnalyzedRow[];
  counts: { total: number; receive: number; reject: number; review: number; ignored: number; pending: number };
  canImport: boolean;
  /** Why the import button is locked (empty when it isn't). */
  blockers: string[];
  warnings: string[];
}

// ---------------------------------------------------------------------

const json = (values: unknown[]) => JSON.stringify(values);
const textList = (n: string) => `(select jsonb_array_elements_text(${n}::jsonb))`;
const uuidList = (n: string) => `(select x::uuid from jsonb_array_elements_text(${n}::jsonb) x)`;

interface CourseRow {
  id: string;
  name: string;
  name_key: string;
  default_hours: number;
  active: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ATTRIBUTE_PARSERS: { field: keyof RowData['attributes']; label: string; parse: (raw: unknown) => Parsed<string> }[] = [
  { field: 'city', label: 'cidade', parse: parseCity },
  { field: 'state', label: 'UF', parse: parseState },
  { field: 'phone', label: 'telefone', parse: parsePhone },
  { field: 'birthDate', label: 'nascimento', parse: (raw) => parseBirthDate(raw) },
  { field: 'gender', label: 'gênero', parse: parseGender },
  { field: 'educationLevel', label: 'escolaridade', parse: parseEducationLevel },
];

function formatHours(hours: number): string {
  return `${formatNumber(hours)} h`;
}

export async function analyzeImport(
  db: Db,
  file: { buffer: Buffer; fileName: string },
  options: ImportOptions,
  /** Fonts and images of the templates; without them only the variables are checked. */
  resources?: ResourceLoader
): Promise<ImportAnalysis> {
  const grid = await readGrid(file.buffer, file.fileName, options.sheet);
  const table: Table = buildTable(grid, options.headerRow);
  if (table.columns.length === 0) throw new UserError('a planilha está vazia', 422, 'empty_file');

  const mapping: Mapping = mapColumns(table.columns, options.mapping);
  const ignored = new Set(options.ignoredRows);
  const warnings: string[] = [];
  const blockers: string[] = [];

  // Columns: type, date order, values -----------------------------------
  const colKey = new Map(table.columns.map((c, i) => [textKey(c), i]));
  const fieldOfColumn = new Map<number, Field>();
  for (const f of FIELDS) if (mapping[f] !== null) fieldOfColumn.set(mapping[f] as number, f);
  const liveRows = table.rows.filter((r) => !ignored.has(r.line));
  const columns: ColumnInfo[] = table.columns.map((name, index) => {
    const cells = liveRows.map((r) => r.cells[index]);
    const detected = detectDateOrder(cells);
    const order = detected ?? options.dateOrder;
    const type = detectColumnType(cells, order);
    const counts = new Map<string, { value: string; count: number }>();
    if (type === 'option' || type === 'text') {
      for (const c of cells) {
        if (isEmpty(c)) continue;
        const k = textKey(c.raw);
        const entry = counts.get(k) ?? { value: c.raw.trim(), count: 0 };
        entry.count += 1;
        counts.set(k, entry);
      }
    }
    return {
      index,
      name,
      type,
      field: fieldOfColumn.get(index) ?? null,
      dateOrder: order,
      values: [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 40),
    };
  });
  const ambiguousDateColumns = columns
    .filter((c) => {
      if (c.dateOrder !== null) return false;
      if (c.type !== 'date' && c.field !== 'completionDate') return false;
      return liveRows.some((r) => {
        const d = readDate(r.cells[c.index], null);
        return !d.ok && d.ambiguous;
      });
    })
    .map((c) => c.name);

  if (mapping.name === null) blockers.push('a planilha precisa de uma coluna com o nome do aluno (escolha qual é)');

  // Courses -------------------------------------------------------------
  const courseColumn = mapping.course !== null;
  const fileCourses = new Map<string, { label: string; rows: number }>();
  if (courseColumn) {
    for (const r of liveRows) {
      const raw = r.cells[mapping.course as number]?.raw.trim() ?? '';
      const k = courseKey(raw);
      if (!k) continue;
      const entry = fileCourses.get(k) ?? { label: raw, rows: 0 };
      entry.rows += 1;
      fileCourses.set(k, entry);
    }
  }
  const courseRows = courseColumn
    ? await db.query<CourseRow>(
        `select id, name, name_key, default_hours::float8 as default_hours, active
           from public.courses where deleted_at is null and name_key in ${textList('$1')}`,
        [json([...fileCourses.keys()])]
      )
    : options.courseId
      ? await db.query<CourseRow>(
          `select id, name, name_key, default_hours::float8 as default_hours, active
             from public.courses where deleted_at is null and id = $1`,
          [options.courseId]
        )
      : [];
  const courseByKey = new Map(courseRows.map((c) => [c.name_key, c]));
  const courseIds = courseRows.map((c) => c.id);

  const editionRows = await db.query<EditionOption & { course_id: string }>(
    `select id, course_id, name, starts_on::text as "startsOn", ends_on::text as "endsOn", status
       from public.editions where deleted_at is null and course_id in ${uuidList('$1')}
      order by starts_on desc, name`,
    [json(courseIds)]
  );
  const editionsOf = (courseId: string) =>
    editionRows.filter((e) => e.course_id === courseId).map(({ course_id: _c, ...e }) => e);

  const courses: CourseInFile[] = [];
  const chosenEdition = new Map<string, EditionOption>();
  const describeCourse = (key: string, label: string, rows: number, course: CourseRow | undefined): CourseInFile => {
    const editions = course ? editionsOf(course.id) : [];
    const chosenId = course ? options.editions[course.id] : undefined;
    const edition = chosenId ? (editions.find((e) => e.id === chosenId) ?? null) : null;
    let problem: string | null = null;
    if (!course) problem = 'curso não cadastrado';
    else if (!course.active) problem = 'o curso está desativado e não aceita importações';
    else if (!chosenId) problem = 'escolha a edição';
    else if (!edition) problem = 'a edição escolhida não é deste curso (ou foi excluída)';
    else if (edition.status === 'closed') problem = 'a edição está encerrada — reabra-a para importar';
    if (course && edition && !problem) chosenEdition.set(course.id, edition);
    return {
      key,
      label,
      rows,
      course: course ? { id: course.id, name: course.name, defaultHours: Number(course.default_hours), active: course.active } : null,
      suggestion: null,
      editions,
      edition,
      problem,
      template: null,
      requiredColumns: [],
    };
  };
  if (courseColumn) {
    for (const [k, { label, rows }] of fileCourses) courses.push(describeCourse(k, label, rows, courseByKey.get(k)));
    for (const c of courses.filter((c) => !c.course)) {
      const [similar] = await db.query<{ id: string; name: string }>(
        `select id, name from public.courses
          where deleted_at is null and active and extensions.similarity(name_key, $1) > 0.3
          order by extensions.similarity(name_key, $1) desc limit 1`,
        [c.key]
      );
      c.suggestion = similar ?? null;
    }
  } else if (options.courseId) {
    const course = courseRows[0];
    if (!course) throw new UserError('curso não encontrado', 404, 'not_found');
    courses.push(describeCourse('', course.name, liveRows.length, course));
  } else {
    blockers.push('a planilha não tem coluna de curso: escolha o curso destes alunos');
  }
  // Template of each chosen edition (T10) ---------------------------------
  const chosenIds = [...chosenEdition.values()].map((e) => e.id);
  const templates = await editionTemplates(db, chosenIds);
  const editionInfo = new Map(
    (
      await db.query<{
        id: string;
        city: string | null;
        modality: string;
        instructors: string | null;
        date_mode: 'interval' | 'days';
        class_days: string[] | null;
      }>(
        'select id, city, modality, instructors, date_mode, class_days::text[] as class_days from public.editions where id = any($1::uuid[])',
        [chosenIds]
      )
    ).map((e) => [e.id, e])
  );
  const headerKeys = new Set(table.columns.map(headerKey));
  for (const c of courses) {
    if (!c.course || c.problem) continue;
    const edition = chosenEdition.get(c.course.id);
    if (!edition) continue;
    const t = templates.get(edition.id);
    if (!t) {
      c.problem = 'o curso não tem template: escolha um na página do curso para poder emitir';
      continue;
    }
    c.template = { id: t.templateId, name: t.templateName, version: t.version?.number ?? null };
    if (!t.version) {
      c.problem = `o template "${t.templateName}" ainda não foi publicado`;
      continue;
    }
    c.requiredColumns = requiredColumns(t.version.document).map((r) => ({ ...r, present: headerKeys.has(headerKey(r.column)) }));
    for (const r of c.requiredColumns.filter((r) => !r.present && !r.optional)) {
      // the rows that receive go to review with the same reason
      warnings.push(`${c.course.name}: a planilha não tem a coluna "${r.column}", usada pela variável {${r.variable}} do template`);
    }
  }

  for (const c of courses) {
    if (c.problem && c.course) blockers.push(`${c.course.name}: ${c.problem}`);
  }

  // Rule ----------------------------------------------------------------
  let rule: SelectionRule | null = null;
  let ruleSource: ImportAnalysis['ruleSource'] = 'none';
  let ruleSavedIn: ImportAnalysis['ruleSavedIn'] = null;
  if (options.rule !== undefined) {
    rule = options.rule;
    ruleSource = 'request';
  } else if (courseIds.length > 0) {
    const [saved] = await db.query<{ course_id: string; name: string; rule: SelectionRule; updated_at: Date | string }>(
      `select r.course_id, c.name, r.rule, r.updated_at from public.course_selection_rules r
         join public.courses c on c.id = r.course_id
        where r.course_id in ${uuidList('$1')} order by r.updated_at desc limit 1`,
      [json(courseIds)]
    );
    if (saved) {
      try {
        rule = parseRule(saved.rule);
        ruleSource = rule ? 'saved' : 'none';
        ruleSavedIn = {
          courseId: saved.course_id,
          courseName: saved.name,
          updatedAt: saved.updated_at instanceof Date ? saved.updated_at.toISOString() : String(saved.updated_at),
        };
      } catch {
        warnings.push(`a regra salva em "${saved.name}" não é mais válida e foi ignorada`);
      }
    }
  }
  const ruleMissingColumns = ruleColumns(rule).filter((c) => !colKey.has(textKey(c)));
  if (ruleMissingColumns.length > 0) {
    blockers.push(`religue as colunas da regra que não estão nesta planilha: ${ruleMissingColumns.join(', ')}`);
  }

  // Rows: data + rule ------------------------------------------------------
  const cellOf = (row: { cells: Cell[] }, field: Field): Cell | undefined =>
    mapping[field] === null ? undefined : row.cells[mapping[field] as number];
  const orderOf = (index: number) => columns[index].dateOrder;

  const analyzed: AnalyzedRow[] = table.rows.map((row) => {
    const cells = row.cells.map((c) => c.raw);
    const read = row.cells.map((c, i) => readValueLabel(c, columns[i].type, columns[i].dateOrder));
    const problems: string[] = [];
    const rowWarnings: string[] = [];

    const rawName = cellOf(row, 'name')?.raw ?? '';
    const key = nameKey(rawName);
    if (mapping.name !== null && !key) problems.push('nome vazio');

    let course: CourseRow | undefined;
    if (courseColumn) {
      const raw = cellOf(row, 'course')?.raw.trim() ?? '';
      if (!raw) problems.push('curso vazio');
      else {
        const info = courses.find((c) => c.key === courseKey(raw));
        course = courseByKey.get(courseKey(raw));
        if (!course) {
          const hint = info?.suggestion ? ` (parecido: "${info.suggestion.name}")` : '';
          problems.push(`curso não cadastrado: "${raw}"${hint}`);
        } else if (info?.problem) problems.push(`${course.name}: ${info.problem}`);
      }
    } else if (options.courseId) {
      course = courseRows[0];
      if (courses[0]?.problem) problems.push(`${course?.name}: ${courses[0].problem}`);
    } else {
      problems.push('escolha o curso');
    }
    const edition = course ? (chosenEdition.get(course.id) ?? null) : null;

    // Hours
    const defaultHours = course ? Number(course.default_hours) : null;
    let fileHours: number | null = null;
    const hoursCell = cellOf(row, 'hours');
    if (hoursCell && !isEmpty(hoursCell)) {
      const n = readNumber(hoursCell);
      fileHours = n.ok && n.value > 0 ? n.value : parseHoursText(hoursCell.raw);
      if (fileHours === null) problems.push(`carga horária ilegível: "${hoursCell.raw.trim()}"`);
    }

    // Completion date
    let completionDate: string | null = null;
    let completionDateFrom: RowData['completionDateFrom'] = null;
    const dateCell = cellOf(row, 'completionDate');
    if (dateCell && !isEmpty(dateCell)) {
      const d = readDate(dateCell, orderOf(mapping.completionDate as number));
      if (d.ok) {
        completionDate = d.value;
        completionDateFrom = 'file';
      } else if (!d.empty && d.ambiguous) {
        problems.push(`data de conclusão ambígua: "${dateCell.raw.trim()}" — escolha o formato das datas`);
      } else {
        problems.push(`data de conclusão ilegível: "${dateCell.raw.trim()}"`);
      }
    } else if (edition) {
      completionDate = edition.endsOn;
      completionDateFrom = 'edition';
    }

    // E-mail and attributes (problems here are warnings, never blocks)
    let email: string | null = null;
    const emailCell = cellOf(row, 'email');
    if (emailCell && !isEmpty(emailCell)) {
      const e = emailCell.raw.trim().toLowerCase();
      if (EMAIL.test(e)) email = e;
      else rowWarnings.push(`e-mail inválido ignorado: "${emailCell.raw.trim()}"`);
    }
    const attributes: RowData['attributes'] = {};
    for (const attr of ATTRIBUTE_PARSERS) {
      const cell = cellOf(row, attr.field);
      if (!cell || isEmpty(cell)) continue;
      const raw: unknown = cell.native instanceof Date ? cell.native.toISOString().slice(0, 10) : cell.raw;
      const parsed = attr.parse(raw);
      if (parsed.invalid) rowWarnings.push(`${attr.label} não reconhecido: "${cell.raw.trim()}" (fica vazio)`);
      else if (parsed.value !== null) attributes[attr.field] = parsed.value;
    }

    const data: RowData = {
      name: formatPersonName(rawName),
      nameKey: key,
      email,
      courseId: course?.id ?? null,
      courseName: course?.name ?? null,
      editionId: edition?.id ?? null,
      editionName: edition?.name ?? null,
      defaultHours,
      fileHours,
      hoursOverride: null,
      completionDate,
      completionDateFrom,
      attributes,
    };

    const base: AnalyzedRow = {
      line: row.line,
      cells,
      read,
      status: 'ignored',
      reason: null,
      decidedBy: null,
      ruleOutcome: null,
      manual: null,
      data,
      student: null,
      homonyms: [],
      redo: null,
      pending: [],
      warnings: rowWarnings,
    };
    if (ignored.has(row.line)) return base;

    const evaluation = evaluateRule(rule, {
      cell: (column) => {
        const i = colKey.get(textKey(column));
        return i === undefined ? undefined : row.cells[i];
      },
      hasColumn: (column) => colKey.has(textKey(column)),
      dateOrder: (column) => {
        const i = colKey.get(textKey(column));
        return i === undefined ? null : orderOf(i);
      },
      edition: edition ? { startsOn: edition.startsOn, endsOn: edition.endsOn } : null,
    });
    base.ruleOutcome = evaluation.outcome;
    base.status = evaluation.outcome;
    base.reason = evaluation.reason || null;
    base.decidedBy = 'rule';

    const manual = options.overrides[row.line] ?? null;
    if (manual) {
      base.manual = manual;
      base.status = manual;
      base.reason = manual === 'reject' ? 'marcada à mão: não recebe' : null;
      base.decidedBy = 'manual';
    }
    if (base.status !== 'reject' && problems.length > 0) {
      base.status = 'review';
      base.reason = problems.join(' · ');
      base.decidedBy = 'check';
    }
    return base;
  });

  // Students ---------------------------------------------------------------
  const keys = [...new Set(analyzed.filter((r) => r.status !== 'ignored' && r.data.nameKey).map((r) => r.data.nameKey))];
  const candidates = await db.query<{
    id: string;
    name: string;
    name_key: string;
    email: string | null;
    city: string | null;
    state: string | null;
    homonym_seq: number;
    courses: string[] | null;
  }>(
    `select s.id, s.name, s.name_key, s.email, s.city, s.state, s.homonym_seq,
            (select coalesce(jsonb_agg(distinct co.name), '[]'::jsonb) from public.certificates c
               join public.courses co on co.id = c.course_id
              where c.student_id = s.id and c.status <> 'canceled') as courses
       from public.students s
      where s.deleted_at is null and s.name_key in ${textList('$1')}
      order by s.homonym_seq`,
    [json(keys)]
  );
  const aliases = await db.query<{ alias: string; id: string; name: string }>(
    `select a.name_key as alias, s.id, s.name from public.student_aliases a
       join public.students s on s.id = a.student_id and s.deleted_at is null
      where a.name_key in ${textList('$1')}`,
    [json(keys)]
  );
  const deleted = new Set(
    (
      await db.query<{ name_key: string }>(
        `select distinct name_key from public.students where deleted_at is not null and name_key in ${textList('$1')}`,
        [json(keys)]
      )
    ).map((r) => r.name_key)
  );
  const candidatesByKey = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const list = candidatesByKey.get(c.name_key) ?? [];
    list.push({
      id: c.id,
      name: c.name,
      email: c.email,
      city: c.city,
      state: c.state,
      homonymSeq: c.homonym_seq,
      courses: Array.isArray(c.courses) ? c.courses : [],
    });
    candidatesByKey.set(c.name_key, list);
  }
  const aliasByKey = new Map(aliases.map((a) => [a.alias, a]));

  const knownIds = [...new Set([...candidates.map((c) => c.id), ...aliases.map((a) => a.id)])];
  const existingCerts = await db.query<{ student_id: string; course_id: string; edition_id: string; edition_name: string }>(
    `select c.student_id, c.course_id, c.edition_id, e.name as edition_name
       from public.certificates c join public.editions e on e.id = c.edition_id
      where c.status <> 'canceled' and c.student_id in ${uuidList('$1')} and c.course_id in ${uuidList('$2')}`,
    [json(knownIds), json(courseIds)]
  );

  for (const row of analyzed) {
    if (row.status === 'ignored' || !row.data.nameKey) continue;
    const k = row.data.nameKey;
    const alias = aliasByKey.get(k);
    const list = candidatesByKey.get(k) ?? [];
    const decision = options.students[row.line];
    let resolution: StudentResolution;
    if (alias) {
      resolution = { kind: 'existing', id: alias.id, name: alias.name, via: 'alias' };
    } else if (list.length === 0) {
      resolution = { kind: 'new', homonymOf: 0 };
    } else {
      const differentEmail = list.length === 1 && row.data.email && list[0].email && list[0].email !== row.data.email;
      if (list.length > 1 || differentEmail) row.homonyms = list;
      if (list.length === 1 && !differentEmail) {
        resolution = { kind: 'existing', id: list[0].id, name: list[0].name, via: 'name' };
      } else if (decision === 'new') {
        resolution = { kind: 'new', homonymOf: list.length };
      } else if (decision && list.some((c) => c.id === decision)) {
        const chosen = list.find((c) => c.id === decision)!;
        resolution = { kind: 'existing', id: chosen.id, name: chosen.name, via: 'choice' };
      } else {
        resolution = {
          kind: 'choose',
          candidates: list,
          why:
            list.length === 1
              ? `já existe "${list[0].name}" com outro e-mail (${list[0].email}) — é a mesma pessoa?`
              : `há ${list.length} alunos com este nome — qual é?`,
        };
      }
    }
    row.student = resolution;
    if (resolution.kind === 'new' && deleted.has(k)) {
      row.warnings.push('há um aluno excluído com este nome: ele não é reutilizado, será criado um novo');
    }
    if (resolution.kind === 'new' && resolution.homonymOf > 0) {
      row.warnings.push(`novo homônimo: já ${resolution.homonymOf === 1 ? 'existe 1 aluno' : `existem ${resolution.homonymOf} alunos`} com este nome`);
    }

    // Certificates the student already has in this course.
    const studentId = resolution.kind === 'existing' ? resolution.id : null;
    if (studentId && row.data.courseId) {
      const mine = existingCerts.filter((c) => c.student_id === studentId && c.course_id === row.data.courseId);
      const here = mine.find((c) => c.edition_id === row.data.editionId);
      if (here && row.status !== 'reject') {
        row.status = 'reject';
        row.reason = `já tem certificado deste curso nesta edição (${here.edition_name})`;
        row.decidedBy = 'check';
      } else if (!here && mine.length > 0) {
        row.redo = `já tem certificado deste curso na edição ${[...new Set(mine.map((c) => c.edition_name))].join(', ')}`;
      }
    } else if (resolution.kind === 'choose' && row.data.editionId) {
      const busy = resolution.candidates.filter((c) =>
        existingCerts.some((x) => x.student_id === c.id && x.edition_id === row.data.editionId)
      );
      if (busy.length > 0) {
        row.warnings.push(`${busy.map((c) => c.email ?? c.name).join(', ')} já tem certificado nesta edição`);
      }
    }
  }

  // Duplicates (rows that would receive) ------------------------------------
  const groups = new Map<string, AnalyzedRow[]>();
  for (const row of analyzed) {
    if (row.status !== 'receive') continue;
    const who = row.data.email ?? `nome:${row.data.nameKey}`;
    const k = `${row.data.editionId}|${who}`;
    groups.set(k, [...(groups.get(k) ?? []), row]);
  }
  for (const dup of groups.values()) {
    if (dup.length < 2) continue;
    const lines = dup.map((r) => r.line).join(', ');
    if (options.duplicates === 'review') {
      for (const r of dup) {
        r.status = 'review';
        r.reason = `linha duplicada (linhas ${lines}) — marque qual não recebe`;
        r.decidedBy = 'check';
      }
      continue;
    }
    const kept = options.duplicates === 'keep_last' ? dup[dup.length - 1] : dup[0];
    for (const r of dup) {
      if (r === kept) continue;
      r.status = 'reject';
      r.reason = `linha duplicada: fica a linha ${kept.line}`;
      r.decidedBy = 'check';
    }
  }
  // Two rows (different e-mails, no homonym choice) on the same student and edition.
  const byStudent = new Map<string, AnalyzedRow>();
  for (const row of analyzed) {
    if (row.status !== 'receive' || row.student?.kind !== 'existing') continue;
    const k = `${row.student.id}|${row.data.editionId}`;
    const first = byStudent.get(k);
    if (first) {
      row.status = 'review';
      row.reason = `é o mesmo aluno da linha ${first.line} nesta edição — marque qual não recebe`;
      row.decidedBy = 'check';
    } else byStudent.set(k, row);
  }

  // Choices still missing ----------------------------------------------------
  for (const row of analyzed) {
    if (row.status !== 'receive') continue;
    if (row.student?.kind === 'choose') row.pending.push('student');
    const { fileHours, defaultHours } = row.data;
    if (fileHours !== null && defaultHours !== null && Math.abs(fileHours - defaultHours) > 1e-9) {
      const choice = options.hours[row.line];
      if (!choice) row.pending.push('hours');
      else if (choice === 'file') row.data.hoursOverride = fileHours;
      if (!choice) {
        row.warnings.push(`carga da planilha (${formatHours(fileHours)}) diferente da padrão do curso (${formatHours(defaultHours)})`);
      }
    }
  }

  // The certificate itself, laid out with the template (T10) ---------------
  // Placeholders stand for what only exists later (verification code,
  // registration number); the batch checks again with the real values.
  const loaded = new Map<string, Promise<TemplateResources>>();
  for (const row of analyzed) {
    if (row.status !== 'receive' || !row.data.editionId || !row.data.completionDate || !row.data.courseName) continue;
    const template = templates.get(row.data.editionId);
    const edition = chosenEdition.get(row.data.courseId!);
    if (!template?.version || !edition) continue;
    const info = editionInfo.get(edition.id);
    const system = systemValuesOf(
      {
        studentName: row.data.name,
        studentEmail: row.data.email,
        studentCity: row.data.attributes.city ?? null,
        studentState: row.data.attributes.state ?? null,
        courseName: row.data.courseName,
        hours: row.data.hoursOverride ?? row.data.defaultHours ?? 0,
        completionDate: row.data.completionDate,
        verificationCode: null,
        registrationLabel: null,
        edition: {
          name: edition.name,
          startsOn: edition.startsOn,
          endsOn: edition.endsOn,
          dateMode: info?.date_mode ?? 'interval',
          classDays: info?.class_days ?? [],
          city: info?.city ?? null,
          modality: info?.modality ?? '',
          instructors: info?.instructors ?? null,
        },
      },
      { preview: true }
    );
    const input = { system, row: sourceData(table.columns, row) };
    const doc = template.version.document;
    let problems: string[];
    if (resources) {
      let res = loaded.get(template.version.id);
      if (!res) {
        res = resources.load(doc);
        loaded.set(template.version.id, res);
      }
      problems = prepareCertificate(doc, await res, input).problems;
    } else {
      problems = resolveVariables(doc, input).problems.map((p) => p.message);
    }
    if (problems.length > 0) {
      row.status = 'review';
      row.reason = `certificado (template "${template.templateName}"): ${problems.join(' · ')}`;
      row.decidedBy = 'check';
      row.pending = [];
    }
  }

  const counts = { total: analyzed.length, receive: 0, reject: 0, review: 0, ignored: 0, pending: 0 };
  for (const row of analyzed) {
    counts[row.status] += 1;
    if (row.pending.length > 0) counts.pending += 1;
  }
  if (counts.review > 0) blockers.push(`${counts.review} linha(s) em Revisar`);
  if (counts.pending > 0) blockers.push(`${counts.pending} linha(s) com escolha pendente (aluno homônimo ou carga horária)`);
  if (counts.receive === 0) blockers.push('nenhuma linha recebe certificado');
  if (ambiguousDateColumns.length > 0 && !options.dateOrder) {
    warnings.push(`datas ambíguas em ${ambiguousDateColumns.join(', ')}: escolha se estão em dia/mês ou mês/dia`);
  }

  const mappingByName = Object.fromEntries(
    FIELDS.map((f) => [f, mapping[f] === null ? null : table.columns[mapping[f] as number]])
  ) as Record<Field, string | null>;

  return {
    fileName: file.fileName,
    format: grid.format,
    sheets: grid.sheets,
    sheet: grid.sheet,
    headerRow: table.headerRow,
    headerRowDetected: table.headerRowDetected,
    emptyRowsSkipped: table.emptyRows,
    emptyMarkers: EMPTY_MARKERS,
    columns,
    mapping: mappingByName,
    fieldLabels: FIELD_LABELS,
    ambiguousDateColumns,
    dateOrder: options.dateOrder,
    courseColumn,
    courses,
    rule,
    ruleSource,
    ruleSavedIn,
    ruleText: describeRule(rule),
    ruleMissingColumns,
    duplicates: options.duplicates,
    rows: analyzed,
    counts,
    canImport: [...new Set(blockers)].length === 0,
    blockers: [...new Set(blockers)],
    warnings,
  };
}

/** The spreadsheet row as stored in certificates.source_data ({ header: shown value }). */
export function sourceData(columns: string[], row: AnalyzedRow): Record<string, string> {
  return Object.fromEntries(columns.map((c, i) => [c, row.cells[i] ?? '']));
}
