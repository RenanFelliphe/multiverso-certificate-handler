// csvReader.ts
// Step 2 — Reading the data.
// Reads the CSV of approved students, validates required fields and
// converts the completion date (format "M/D/YY HH:MM:SS", e.g. from
// Microsoft Forms/Excel) into a long-form Portuguese date (e.g.
// "14 de julho de 2026" — printed as-is on the certificate).

import fs from 'fs';
import csvParser from 'csv-parser';
import type { CsvRowError, ReadStudentsResult, Student } from './types';

const PORTUGUESE_MONTHS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

type InternalField = 'name' | 'email' | 'course' | 'hours' | 'completionDate';

const REQUIRED_FIELDS: Exclude<InternalField, 'email'>[] = ['name', 'course', 'hours', 'completionDate'];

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
    throw new Error(`empty or invalid completion date: "${value}"`);
  }

  const dateOnly = value.trim().split(' ')[0];
  const parts = dateOnly.split('/');

  if (parts.length !== 3) {
    throw new Error(`unrecognized date format: "${value}"`);
  }

  const month = parseInt(parts[0], 10);
  const day = parseInt(parts[1], 10);
  let year = parseInt(parts[2], 10);

  if (Number.isNaN(month) || Number.isNaN(day) || Number.isNaN(year)) {
    throw new Error(`non-numeric completion date: "${value}"`);
  }

  if (month < 1 || month > 12) {
    throw new Error(`month out of range (1-12) in "${value}"`);
  }

  if (day < 1 || day > 31) {
    throw new Error(`day out of range (1-31) in "${value}"`);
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
      errors.push(`missing required field: "${field}"`);
    }
  }
  return errors;
}

export function readStudents(csvPath: string): Promise<ReadStudentsResult> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(csvPath)) {
      reject(new Error(`CSV file not found: ${csvPath}`));
      return;
    }

    const students: Student[] = [];
    const errors: CsvRowError[] = [];
    let lineNumber = 1;
    const firstLine = readFirstLine(csvPath);
    const separator = detectSeparator(firstLine);

    fs.createReadStream(csvPath, { encoding: 'utf8' })
      .pipe(csvParser({ separator }))
      .on('data', (rawRecord: Record<string, string>) => {
        lineNumber += 1;
        const record: RawRecord = {};
        for (const key of Object.keys(rawRecord)) {
          const internalField = mapField(key.trim());
          if (!internalField || internalField === 'email') continue;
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
        });
      })
      .on('end', () => {
        resolve({ students, errors });
      })
      .on('error', (err: Error) => {
        reject(new Error(`failed to read CSV: ${err.message}`));
      });
  });
}
