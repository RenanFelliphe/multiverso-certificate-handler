// templates/systemValues.ts
// Values of the system variables (docs/templates/design.md §9.1), from a
// standalone-tool student or from a certificate in the database.

import { courseDatesText, longDate, longPeriod, parseDateValue, type CourseDates, type DateParts } from '@certificados/template-engine';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { Student } from '../types';

export type SystemValues = Record<string, string | null>;

const MODALITY_LABELS: Record<string, string> = {
  in_person: 'Presencial',
  live_online: 'Online ao vivo',
  self_paced: 'EAD (no seu ritmo)',
  hybrid: 'Híbrido',
};

const isoText = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

function long(value: Date | string | null): string | null {
  const parsed = isoText(value) && parseDateValue(isoText(value)!);
  return parsed ? longDate(parsed) : null;
}

/** Today in Brasília (yyyy-mm-dd): the day a batch is generated is the issue date. */
export function todayInBrazil(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const hoursText = (hours: number) => hours.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** Standalone tool (no database): the CSV already brings everything printed. */
export function studentSystemValues(student: Student): SystemValues {
  return {
    nome: student.name,
    curso: student.course,
    carga_horaria: String(student.hours),
    data_conclusao: student.completionDate,
    data_emissao: long(todayInBrazil()),
    aluno_email: student.email ?? null,
  };
}

/** What the system variables of a certificate are made of. */
export interface CertificateFacts {
  studentName: string;
  studentEmail: string | null;
  studentCity: string | null;
  studentState: string | null;
  courseName: string;
  hours: number;
  /** yyyy-mm-dd */
  completionDate: string;
  verificationCode: string | null;
  /** "0042/2026", or null before the batch. */
  registrationLabel: string | null;
  edition: {
    name: string;
    startsOn: string;
    endsOn: string;
    /** "days": the class days (yyyy-mm-dd); "interval": startsOn–endsOn. */
    dateMode: 'interval' | 'days';
    classDays: string[];
    city: string | null;
    modality: string;
    instructors: string | null;
  };
}

/** The edition's dates for {edicao_data}: its class days, or its interval. */
function courseDatesOf(edition: CertificateFacts['edition']): CourseDates | null {
  const parse = (v: string) => parseDateValue(v.slice(0, 10)) as DateParts | null;
  if (edition.dateMode === 'days') {
    const days = edition.classDays.map(parse).filter((d): d is DateParts => d !== null);
    return days.length ? { mode: 'days', days } : null;
  }
  const start = parse(edition.startsOn);
  const end = parse(edition.endsOn);
  return start && end ? { mode: 'interval', start, end } : null;
}

/**
 * The system values (design §9.1). Before entering a batch there is no
 * registration number (and, in the import, no verification code yet):
 * `preview` prints placeholders of the same size, so the layout can be
 * checked.
 */
export function systemValuesOf(facts: CertificateFacts, { preview = false } = {}): SystemValues {
  const start = parseDateValue(facts.edition.startsOn.slice(0, 10));
  const end = parseDateValue(facts.edition.endsOn.slice(0, 10));
  const dates = courseDatesOf(facts.edition);
  const year = facts.completionDate.slice(0, 4);
  return {
    nome: facts.studentName,
    curso: facts.courseName,
    carga_horaria: hoursText(facts.hours),
    data_conclusao: long(facts.completionDate),
    codigo_verificacao: facts.verificationCode ?? (preview ? 'XXXX-XXXX' : null),
    numero_registro: facts.registrationLabel ?? (preview ? `0000/${year}` : null),
    edicao: facts.edition.name,
    edicao_inicio: long(facts.edition.startsOn),
    edicao_fim: long(facts.edition.endsOn),
    edicao_periodo: start && end ? longPeriod(start, end) : null,
    edicao_data: dates && courseDatesText(dates, 'long'),
    edicao_data_numerica: dates && courseDatesText(dates, 'numeric'),
    // a batch freezes the values it printed: this is the day it was generated
    data_emissao: long(todayInBrazil()),
    edicao_cidade: facts.edition.city,
    edicao_modalidade: MODALITY_LABELS[facts.edition.modality] ?? facts.edition.modality,
    edicao_instrutores: facts.edition.instructors,
    aluno_email: facts.studentEmail,
    aluno_cidade: facts.studentCity,
    aluno_uf: facts.studentState,
  };
}

interface CertificateRow {
  id: string;
  student_name: string;
  student_email: string | null;
  student_city: string | null;
  student_state: string | null;
  course_name: string;
  effective_hours: number;
  completion_date: Date | string;
  verification_code: string;
  registration_label: string | null;
  edition_name: string;
  starts_on: Date | string;
  ends_on: Date | string;
  date_mode: 'interval' | 'days';
  class_days: string[] | null;
  edition_city: string | null;
  modality: string;
  instructors: string | null;
  source_data: Record<string, unknown> | string | null;
}

export interface CertificateData {
  system: SystemValues;
  row: Record<string, unknown>;
  facts: CertificateFacts;
}

/** System values and spreadsheet row of many certificates (ids not found are left out). */
export async function certificatesData(db: Db, ids: string[], { preview = false } = {}): Promise<Map<string, CertificateData>> {
  if (ids.length === 0) return new Map();
  const rows = await db.query<CertificateRow>(
    `select v.id, v.student_name, v.student_email, s.city as student_city, s.state as student_state,
            v.course_name, v.effective_hours::float8 as effective_hours, v.completion_date,
            v.verification_code, v.registration_label, v.edition_name,
            e.starts_on, e.ends_on, e.date_mode, e.class_days::text[] as class_days, e.city as edition_city, e.modality, e.instructors, v.source_data
       from public.certificates_overview v
       join public.students s on s.id = v.student_id
       join public.editions e on e.id = v.edition_id
      where v.id = any($1::uuid[])`,
    [ids]
  );
  const result = new Map<string, CertificateData>();
  for (const row of rows) {
    const facts: CertificateFacts = {
      studentName: row.student_name,
      studentEmail: row.student_email,
      studentCity: row.student_city,
      studentState: row.student_state,
      courseName: row.course_name,
      hours: Number(row.effective_hours),
      completionDate: isoText(row.completion_date)!,
      verificationCode: row.verification_code,
      registrationLabel: row.registration_label,
      edition: {
        name: row.edition_name,
        startsOn: isoText(row.starts_on)!,
        endsOn: isoText(row.ends_on)!,
        dateMode: row.date_mode,
        classDays: row.class_days ?? [],
        city: row.edition_city,
        modality: row.modality,
        instructors: row.instructors,
      },
    };
    const source = typeof row.source_data === 'string' ? JSON.parse(row.source_data) : row.source_data;
    result.set(row.id, { facts, row: source ?? {}, system: systemValuesOf(facts, { preview }) });
  }
  return result;
}

/** System values and spreadsheet row of one certificate (404 when it doesn't exist). */
export async function certificateData(db: Db, certificateId: string, { preview = false } = {}): Promise<CertificateData> {
  const found = (await certificatesData(db, [certificateId], { preview })).get(certificateId);
  if (!found) throw new UserError('certificado não encontrado', 404, 'not_found');
  return found;
}
