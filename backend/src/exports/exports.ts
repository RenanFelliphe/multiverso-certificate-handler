// exports/exports.ts
// CSV and Excel of the lists (plan C8; docs/cursos-alunos-dashboards/design.md
// §9.4): certificates, students, courses and editions, with the same
// filters as the list screens (the same query functions are used, page by
// page, so the file has exactly what the screen lists).
//
// LGPD (design §5.1): phone and birth date never leave in an export.
//
// CSV: `;` as separator and a UTF-8 BOM (what Excel in Portuguese opens
// correctly), RFC 4180 quoting, and cells that start with = + - @ get a
// leading apostrophe so a spreadsheet doesn't run them as formulas.

import ExcelJS from 'exceljs';
import { isUuid, queryText } from '../catalog/input';
import { courseFilters, listCourses } from '../catalog/courses';
import { listAllEditions } from '../catalog/editions';
import { listStudents } from '../catalog/students';
import { listCertificates } from '../certificates/service';
import type { Db } from '../db';
import { UserError } from '../errors';

export const EXPORT_KINDS = ['certificates', 'students', 'courses', 'editions'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ExportFormat = 'csv' | 'xlsx';

/** Most rows in one file (the screen's filters narrow it down). */
export const MAX_EXPORT_ROWS = 50_000;

type Cell = string | number | null;

interface Column<T> {
  header: string;
  width?: number;
  value: (row: T) => Cell;
}

export interface Table {
  title: string;
  fileBase: string;
  headers: string[];
  widths: number[];
  rows: Cell[][];
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  in_signing: 'Aguardando assinatura',
  signed: 'Assinado',
  canceled: 'Cancelado',
};
const MODALITY_LABELS: Record<string, string> = {
  in_person: 'Presencial',
  live_online: 'Online ao vivo',
  self_paced: 'EAD (no seu ritmo)',
  hybrid: 'Híbrido',
};
const LEVEL_LABELS: Record<string, string> = { introductory: 'Introdutório', intermediate: 'Intermediário', advanced: 'Avançado' };

/** yyyy-mm-dd(…) → dd/mm/aaaa */
function brDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

function table<T>(title: string, fileBase: string, columns: Column<T>[], items: T[]): Table {
  return {
    title,
    fileBase,
    headers: columns.map((c) => c.header),
    widths: columns.map((c) => c.width ?? 16),
    rows: items.map((item) => columns.map((c) => c.value(item))),
  };
}

async function collect<T>(fetchPage: (page: number) => Promise<{ items: T[]; total: number }>, pageSize: number): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const { items, total } = await fetchPage(page);
    if (total > MAX_EXPORT_ROWS) {
      throw new UserError(`a lista tem ${total} linhas; o limite da exportação é ${MAX_EXPORT_ROWS} — refine os filtros`, 422, 'too_many');
    }
    all.push(...items);
    if (items.length < pageSize) return all;
  }
}

async function buildTable(db: Db, kind: ExportKind, query: Record<string, unknown>): Promise<Table> {
  if (kind === 'certificates') {
    const items = await collect((page) => listCertificates(db, { ...query, page: String(page), pageSize: '500' }), 500);
    return table('Certificados', 'certificados', [
      { header: 'Aluno', width: 34, value: (c) => c.studentName },
      { header: 'E-mail', width: 30, value: (c) => c.studentEmail },
      { header: 'Curso', width: 34, value: (c) => c.courseName },
      { header: 'Edição', width: 22, value: (c) => c.editionName },
      { header: 'Status', width: 20, value: (c) => STATUS_LABELS[c.status] ?? c.status },
      { header: 'Conclusão', width: 12, value: (c) => brDate(c.completionDate) },
      { header: 'Carga horária', width: 12, value: (c) => c.hours },
      { header: 'Código de verificação', width: 20, value: (c) => c.verificationCode },
      { header: 'Nº de registro', width: 14, value: (c) => c.registrationLabel },
      { header: 'Lote', width: 8, value: (c) => (c.batch ? c.batch.number : null) },
      { header: 'Assinado em', width: 12, value: (c) => brDate(c.signedAt) },
      { header: 'Cancelado em', width: 12, value: (c) => brDate(c.canceledAt) },
    ], items);
  }
  if (kind === 'students') {
    const items = await collect((page) => listStudents(db, { ...query, page: String(page), pageSize: '200' }), 200);
    return table('Alunos', 'alunos', [
      { header: 'Nome', width: 34, value: (s) => s.name },
      { header: 'E-mail', width: 30, value: (s) => s.email },
      { header: 'Cidade', width: 20, value: (s) => s.city },
      { header: 'UF', width: 6, value: (s) => s.state },
      { header: 'Certificados', width: 12, value: (s) => s.certificates },
      { header: 'Cursos', width: 10, value: (s) => s.courses },
      { header: 'Cadastrado em', width: 14, value: (s) => brDate(s.createdAt) },
    ], items);
  }
  if (kind === 'courses') {
    const items = await listCourses(db, courseFilters(query));
    if (items.length > MAX_EXPORT_ROWS) throw new UserError('lista grande demais para exportar', 422, 'too_many');
    return table('Cursos', 'cursos', [
      { header: 'Curso', width: 36, value: (c) => c.name },
      { header: 'Carga padrão', width: 12, value: (c) => c.defaultHours },
      { header: 'Situação', width: 10, value: (c) => (c.active ? 'Ativo' : 'Inativo') },
      { header: 'Origem', width: 20, value: (c) => c.source?.name ?? null },
      { header: 'Programa', width: 20, value: (c) => c.program?.name ?? null },
      { header: 'Área', width: 20, value: (c) => c.area?.name ?? null },
      { header: 'Nível', width: 14, value: (c) => (c.level ? LEVEL_LABELS[c.level] : null) },
      { header: 'Modalidade', width: 18, value: (c) => (c.defaultModality ? MODALITY_LABELS[c.defaultModality] : null) },
      { header: 'Meta anual', width: 10, value: (c) => c.annualGoal },
      { header: 'Edições', width: 9, value: (c) => c.editions },
      { header: 'Certificados', width: 12, value: (c) => c.certificates },
      { header: 'Alunos', width: 9, value: (c) => c.students },
      { header: 'Etiquetas', width: 20, value: (c) => c.tags.join(', ') || null },
      { header: 'Template', width: 24, value: (c) => c.template?.name ?? null },
    ], items);
  }
  const course = queryText(query, 'course');
  if (course && !isUuid(course)) throw new UserError('curso não encontrado', 404, 'not_found');
  const items = await listAllEditions(db, course || null);
  return table('Edições', 'edicoes', [
    { header: 'Curso', width: 34, value: (e) => e.courseName },
    { header: 'Edição', width: 24, value: (e) => e.name },
    { header: 'Início', width: 12, value: (e) => brDate(e.startsOn) },
    { header: 'Fim', width: 12, value: (e) => brDate(e.endsOn) },
    { header: 'Modalidade', width: 18, value: (e) => MODALITY_LABELS[e.modality] ?? e.modality },
    { header: 'Local', width: 18, value: (e) => e.city },
    { header: 'Instrutores', width: 24, value: (e) => e.instructors },
    { header: 'Situação', width: 10, value: (e) => (e.status === 'open' ? 'Aberta' : 'Encerrada') },
    { header: 'Meta', width: 8, value: (e) => e.goal },
    { header: 'Inscritos', width: 10, value: (e) => e.enrolledCount },
    { header: 'Certificados', width: 12, value: (e) => e.certificates },
  ], items);
}

/** A cell as CSV text: formula-looking values neutralized, quoted when needed. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'number' ? String(value).replace('.', ',') : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(t: Pick<Table, 'headers' | 'rows'>): Uint8Array {
  const lines = [t.headers, ...t.rows].map((row) => row.map(csvCell).join(';'));
  return new TextEncoder().encode(`﻿${lines.join('\r\n')}\r\n`);
}

export async function toXlsx(t: Table): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Certificados Multiverso';
  const sheet = workbook.addWorksheet(t.title, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = t.headers.map((header, i) => ({ header, width: t.widths[i] }));
  sheet.getRow(1).font = { bold: true };
  // Text cells are written as text (no formula evaluation in exceljs).
  for (const row of t.rows) sheet.addRow(row.map((v) => (v === null ? null : v)));
  if (t.rows.length > 0) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.headers.length } };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export interface ExportFile {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
  rows: number;
}

export async function exportList(db: Db, kind: string, query: Record<string, unknown>, today = new Date()): Promise<ExportFile> {
  if (!(EXPORT_KINDS as readonly string[]).includes(kind)) throw new UserError('exportação não encontrada', 404, 'not_found');
  const format = (queryText(query, 'format') || 'csv') as ExportFormat;
  if (format !== 'csv' && format !== 'xlsx') throw new UserError('formato inválido (use csv ou xlsx)', 422, 'invalid_field');
  const t = await buildTable(db, kind as ExportKind, query);
  const stamp = today.toISOString().slice(0, 10);
  return format === 'csv'
    ? { bytes: toCsv(t), fileName: `${t.fileBase}-${stamp}.csv`, contentType: 'text/csv; charset=utf-8', rows: t.rows.length }
    : {
        bytes: await toXlsx(t),
        fileName: `${t.fileBase}-${stamp}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        rows: t.rows.length,
      };
}
