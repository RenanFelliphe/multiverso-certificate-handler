// csvReader.ts
// Step 2 — Reading the data.
// Reads the CSV of approved students, validates required fields and
// converts the completion date (format "M/D/YY HH:MM:SS", e.g. from
// Microsoft Forms/Excel) into a long-form Portuguese date (e.g.
// "14 de julho de 2026" — printed as-is on the certificate).

import fs from 'fs';
import { Readable } from 'stream';
import csvParser from 'csv-parser';
import type { CsvRowError, ReadStudentsResult, Student } from './types';

const PORTUGUESE_MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

type InternalField = 'name' | 'email' | 'course' | 'hours' | 'completionDate';

const REQUIRED_FIELDS: Exclude<InternalField, 'email'>[] = ['name', 'course', 'hours', 'completionDate'];

const FIELD_LABELS: Record<Exclude<InternalField, 'email'>, string> = {
  name: 'Nome',
  course: 'Curso',
  hours: 'Carga Horária',
  completionDate: 'Data de Conclusão',
};

function normalizeText(text: unknown): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '')
    .replace(/[-_]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

// Maps a CSV header (in Portuguese, as exported by Forms/Excel) to the
// internal English field name used throughout the codebase.
function mapField(fieldName: string): InternalField | null {
  const key = normalizeText(fieldName);

  if (['nome', 'nomecompleto', 'aluno'].includes(key)) return 'name';
  if (['email', 'emailaddress', 'mail', 'e-mail'].includes(key)) return 'email';
  if (['curso', 'nomecurso', 'formacao'].includes(key)) return 'course';
  if (['cargahoraria', 'horariadecarga', 'carga', 'cargahora'].includes(key)) return 'hours';
  if (['datadeconclusao', 'dataconclusao', 'data', 'datafinalizacao'].includes(key)) return 'completionDate';

  return null;
}

function detectSeparator(headerLine: string): string {
  if (!headerLine || typeof headerLine !== 'string') return ',';

  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let maxCount = -1;

  for (const candidate of candidates) {
    const count = headerLine.split(candidate).length - 1;
    if (count > maxCount) {
      maxCount = count;
      best = candidate;
    }
  }

  return best;
}

function readFirstLine(csvPath: string): string {
  const fd = fs.openSync(csvPath, 'r');
  try {
    const buffer = Buffer.alloc(1024);
    const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const content = buffer.slice(0, bytes).toString('utf8');
    return content.split(/\r?\n/)[0].replace(/^\uFEFF/, '') || '';
  } finally {
    fs.closeSync(fd);
  }
}

// Returns the date formatted in long-form Portuguese, since that's the
// actual text printed on the certificate for Brazilian students.
export function formatDateLongPortuguese(value: string): string {
  if (!value || typeof value !== 'string') {
    throw new Error(`data de conclusão vazia ou inválida: "${value}"`);
  }

  const dateOnly = value.trim().split(' ')[0];
  const parts = dateOnly.split('/');

  if (parts.length !== 3) {
    throw new Error(`formato de data não reconhecido (esperado M/D/AA): "${value}"`);
  }

  const month = parseInt(parts[0], 10);
  const day = parseInt(parts[1], 10);
  let year = parseInt(parts[2], 10);

  if (Number.isNaN(month) || Number.isNaN(day) || Number.isNaN(year)) {
    throw new Error(`data de conclusão não numérica: "${value}"`);
  }

  if (month < 1 || month > 12) {
    throw new Error(`mês fora do intervalo (1-12) em "${value}"`);
  }

  if (day < 1 || day > 31) {
    throw new Error(`dia fora do intervalo (1-31) em "${value}"`);
  }

  if (year < 100) {
    year += 2000;
  }

  return `${day} de ${PORTUGUESE_MONTHS[month - 1]} de ${year}`;
}

type RawRecord = Partial<Record<Exclude<InternalField, 'email'>, string>>;

export function validateFields(record: RawRecord): string[] {
  const errors: string[] = [];
  for (const field of REQUIRED_FIELDS) {
    const value = record[field];
    if (value === undefined || value === null || String(value).trim() === '') {
      errors.push(`campo obrigatório ausente: "${FIELD_LABELS[field]}"`);
    }
  }
  return errors;
}

/**
 * Reads the students from a CSV file on disk (used by the CLI).
 */
export function readStudents(csvPath: string): Promise<ReadStudentsResult> {
  if (!fs.existsSync(csvPath)) {
    return Promise.reject(new Error(`CSV file not found: ${csvPath}`));
  }
  const firstLine = readFirstLine(csvPath);
  return parseStudentsStream(fs.createReadStream(csvPath, { encoding: 'utf8' }), detectSeparator(firstLine));
}

/**
 * Decodes an uploaded CSV. Excel on Windows often saves "CSV" as
 * Windows-1252 instead of UTF-8, which would turn "Carga Horária" into
 * "Carga Hor�ria"; when the bytes aren't valid UTF-8, fall back to
 * latin1 (a superset-compatible decoding for those files).
 */
function decodeCsvBuffer(buffer: Buffer): string {
  const utf8 = buffer.toString('utf8');
  return utf8.includes('\uFFFD') ? buffer.toString('latin1') : utf8;
}

/**
 * Reads the students from CSV content already in memory (e.g. an upload
 * received by the HTTP API).
 */
export function parseStudentsCsv(content: string | Buffer): Promise<ReadStudentsResult> {
  const text = (typeof content === 'string' ? content : decodeCsvBuffer(content)).replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  return parseStudentsStream(Readable.from([text]), detectSeparator(firstLine));
}

function parseStudentsStream(input: Readable, separator: string): Promise<ReadStudentsResult> {
  return new Promise((resolve, reject) => {
    const students: Student[] = [];
    const errors: CsvRowError[] = [];
    let lineNumber = 1;

    input
      .pipe(csvParser({ separator, mapHeaders: ({ header }) => header.replace(/^\uFEFF/, '') }))
      .on('data', (rawRecord: Record<string, string>) => {
        lineNumber += 1;
        const record: RawRecord = {};
        let email: string | undefined;
        for (const key of Object.keys(rawRecord)) {
          const internalField = mapField(key.trim());
          if (!internalField) continue;
          if (internalField === 'email') {
            email = (rawRecord[key] || '').trim() || undefined;
            continue;
          }
          record[internalField] = (rawRecord[key] || '').trim();
        }

        const fieldErrors = validateFields(record);
        if (fieldErrors.length > 0) {
          errors.push({ line: lineNumber, reason: fieldErrors.join('; ') });
          return;
        }

        let formattedDate: string;
        try {
          formattedDate = formatDateLongPortuguese(record.completionDate as string);
        } catch (err) {
          errors.push({ line: lineNumber, reason: (err as Error).message });
          return;
        }

        students.push({
          name: record.name as string,
          course: record.course as string,
          hours: record.hours as string,
          completionDate: formattedDate,
          ...(email ? { email } : {}),
        });
      })
      .on('end', () => {
        resolve({ students, errors });
      })
      .on('error', (err: Error) => {
        reject(new Error(`falha ao ler o CSV: ${err.message}`));
      });
  });
}
