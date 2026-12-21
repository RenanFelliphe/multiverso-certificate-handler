// services.ts
// Small operations used directly by the HTTP API (server.ts), on bytes in
// memory. The heavy ones (generate, split, merge) run as chunked jobs —
// see jobs/.

import { parseStudentsCsv } from './csvReader';
import { validateStudentLayout } from './legacy/certificateGenerator';
import type { CsvRowError, Student } from './types';

export interface StudentRow extends Student {
  /** Reason the certificate can't be generated (e.g. text too long), or null. */
  problem: string | null;
}

export interface CsvAnalysis {
  students: StudentRow[];
  rowErrors: CsvRowError[];
}

/** Parses an uploaded CSV and flags, per student, layout problems. */
export async function analyzeCsv(content: Buffer): Promise<CsvAnalysis> {
  const { students, errors } = await parseStudentsCsv(content);
  if (students.length === 0 && errors.length === 0) {
    throw new Error(
      'nenhum aluno encontrado — confira se o arquivo é um CSV com as colunas Nome, Curso, Carga Horária e Data de Conclusão'
    );
  }
  const rows: StudentRow[] = [];
  for (const student of students) {
    let problem: string | null = null;
    try {
      await validateStudentLayout(student);
    } catch (err) {
      problem = (err as Error).message;
    }
    rows.push({ ...student, problem });
  }
  return { students: rows, rowErrors: errors };
}

/** Validates a student object coming from the client (JSON body). */
export function parseStudentInput(value: unknown): Student {
  if (!value || typeof value !== 'object') {
    throw new Error('aluno inválido');
  }
  const v = value as Record<string, unknown>;
  const field = (key: string, label: string): string => {
    const raw = v[key];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      throw new Error(`campo obrigatório ausente: "${label}"`);
    }
    return String(raw).trim();
  };
  const student: Student = {
    name: field('name', 'Nome'),
    course: field('course', 'Curso'),
    hours: field('hours', 'Carga Horária'),
    completionDate: field('completionDate', 'Data de Conclusão'),
  };
  if (typeof v.email === 'string' && v.email.trim() !== '') {
    student.email = v.email.trim();
  }
  return student;
}

export interface GeneratedFile {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
}
