// dashboards/editionReport.ts
// Edition report (plan C11; docs/cursos-alunos-dashboards/design.md §9.8):
// a fixed system layout (not the template editor), drawn with pdf-lib and
// the system font (Montserrat, backend/design/fonts):
//
//   page 1  — cover: course, edition, period, modality, place, instructors,
//             course attributes and the indicators (concluintes, goal,
//             enrolled, completion rate, certified hours, status);
//   page 2+ — the students (not canceled), by name, with completion date,
//             hours, status and verification code; the header repeats on
//             every page.
//
// Every page carries "generated on … by …" and "page X of Y".

import fs from 'fs';
import path from 'path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { getCourse } from '../catalog/courses';
import { getEdition } from '../catalog/editions';
import { editionIndicators } from '../catalog/indicators';
import type { Db } from '../db';
import { BUILTIN_FONT_DIR } from '../templates/resources';

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const INK = rgb(0x23 / 255, 0x24 / 255, 0x26 / 255);
const MUTED = rgb(0x5f / 255, 0x60 / 255, 0x62 / 255);
const BRAND = rgb(0x1d / 255, 0x6b / 255, 0x66 / 255);
const LINE = rgb(0xdc / 255, 0xdf / 255, 0xda / 255);
const ZEBRA = rgb(0xf7 / 255, 0xf8 / 255, 0xf6 / 255);
const TINT = rgb(0xee / 255, 0xf9 / 255, 0xf7 / 255);

const MODALITY: Record<string, string> = {
  in_person: 'Presencial',
  live_online: 'Online ao vivo',
  self_paced: 'EAD (no seu ritmo)',
  hybrid: 'Híbrido',
};
const LEVEL: Record<string, string> = { introductory: 'Introdutório', intermediate: 'Intermediário', advanced: 'Avançado' };
const STATUS: Record<string, string> = { pending: 'Pendente', in_signing: 'Aguard. assinatura', signed: 'Assinado' };

export interface ReportRow {
  name: string;
  completionDate: string;
  hours: number;
  status: string;
  verificationCode: string;
  registrationLabel: string | null;
}

const brDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};
const nf = (n: number, digits = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });
const hoursText = (h: number) => `${nf(h)} h`;
const pct = (r: number) => `${nf(r * 100, 0)}%`;

let fontCache: { regular: Uint8Array; bold: Uint8Array } | null = null;
function fontFiles() {
  fontCache ??= {
    regular: fs.readFileSync(path.join(BUILTIN_FONT_DIR, 'Montserrat-Regular.ttf')),
    bold: fs.readFileSync(path.join(BUILTIN_FONT_DIR, 'Montserrat-Bold.ttf')),
  };
  return fontCache;
}

/** Cuts the text with "…" so it fits in `width`. */
function fit(text: string, font: PDFFont, size: number, width: number): string {
  if (font.widthOfTextAtSize(text, size) <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (font.widthOfTextAtSize(`${text.slice(0, mid).trimEnd()}…`, size) <= width) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

/** Breaks the text into lines of at most `width` (long words are cut). */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) line = candidate;
    else {
      if (line) lines.push(line);
      line = font.widthOfTextAtSize(word, size) <= width ? word : fit(word, font, size, width);
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export interface EditionReport {
  bytes: Uint8Array;
  fileName: string;
  rows: number;
}

function slug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 60);
}

export async function editionReport(
  db: Db,
  editionId: string,
  options: { generatedBy: string; now?: Date }
): Promise<EditionReport> {
  const edition = await getEdition(db, editionId);
  const course = await getCourse(db, edition.courseId);
  const ind = (await editionIndicators(db, edition.courseId))[edition.id];
  const rows = (
    await db.query<{
      student_name: string;
      completion_date: string;
      effective_hours: number;
      status: string;
      verification_code: string;
      registration_label: string | null;
    }>(
      `select student_name, completion_date::text as completion_date, effective_hours::float8 as effective_hours, status,
              verification_code, registration_label
         from public.certificates_overview
        where edition_id = $1 and status <> 'canceled' and not hidden_by_deletion
        order by student_name, completion_date`,
      [editionId]
    )
  ).map<ReportRow>((r) => ({
    name: r.student_name,
    completionDate: r.completion_date,
    hours: Number(r.effective_hours),
    status: r.status,
    verificationCode: r.verification_code,
    registrationLabel: r.registration_label,
  }));

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const files = fontFiles();
  const regular = await pdf.embedFont(files.regular, { subset: true });
  const bold = await pdf.embedFont(files.bold, { subset: true });
  pdf.setTitle(`Relatório — ${course.name} — ${edition.name}`);
  pdf.setCreator('Central de Certificados');
  pdf.setProducer('Central de Certificados');

  const now = options.now ?? new Date();
  const contentWidth = A4.width - 2 * MARGIN;
  const text = (page: PDFPage, value: string, x: number, y: number, size: number, font = regular, color = INK) =>
    page.drawText(value, { x, y, size, font, color });

  // ------------------------------------------------------------------
  // Cover
  // ------------------------------------------------------------------
  const cover = pdf.addPage([A4.width, A4.height]);
  cover.drawRectangle({ x: 0, y: A4.height - 6, width: A4.width, height: 6, color: BRAND });
  let y = A4.height - MARGIN - 8;
  text(cover, 'RELATÓRIO DA EDIÇÃO', MARGIN, y, 9, bold, BRAND);
  y -= 30;
  for (const line of wrap(course.name, bold, 22, contentWidth)) {
    text(cover, line, MARGIN, y, 22, bold);
    y -= 28;
  }
  for (const line of wrap(edition.name, regular, 15, contentWidth)) {
    text(cover, line, MARGIN, y + 2, 15, regular, MUTED);
    y -= 20;
  }
  y -= 14;

  const info: [string, string | null][] = [
    ['Período', `${brDate(edition.startsOn)} a ${brDate(edition.endsOn)}`],
    ['Modalidade', MODALITY[edition.modality] ?? edition.modality],
    ['Local', edition.city],
    ['Instrutor(es)', edition.instructors],
    ['Situação', edition.status === 'open' ? 'Aberta' : 'Encerrada'],
    ['Carga horária padrão', hoursText(course.defaultHours)],
    ['Origem', course.source?.name ?? null],
    ['Programa', course.program?.name ?? null],
    ['Área temática', course.area?.name ?? null],
    ['Nível', course.level ? LEVEL[course.level] : null],
  ];
  const labelWidth = 130;
  for (const [label, value] of info) {
    if (!value) continue;
    const lines = wrap(value, regular, 10.5, contentWidth - labelWidth);
    text(cover, label, MARGIN, y, 9.5, bold, MUTED);
    lines.forEach((line, i) => text(cover, line, MARGIN + labelWidth, y - i * 14, 10.5));
    y -= 14 * lines.length + 6;
    cover.drawLine({ start: { x: MARGIN, y: y + 2 }, end: { x: A4.width - MARGIN, y: y + 2 }, thickness: 0.5, color: LINE });
    y -= 8;
  }

  // Indicators: 3 per row
  y -= 16;
  text(cover, 'INDICADORES', MARGIN, y, 9, bold, BRAND);
  y -= 14;
  const certificates = ind?.certificates ?? 0;
  const signed = ind?.byStatus.signed ?? 0;
  const tiles: [string, string, string | null][] = [
    ['Concluintes', nf(certificates, 0), edition.goal ? `meta ${nf(edition.goal, 0)} · ${pct(certificates / edition.goal)} da meta` : 'sem meta definida'],
    ['Inscritos', edition.enrolledCount === null ? '—' : nf(edition.enrolledCount, 0), edition.enrolledCount === null ? 'não informado' : null],
    ['Taxa de conclusão', ind?.completionRate === null || ind?.completionRate === undefined ? 'sem dados' : pct(ind.completionRate), 'concluintes ÷ inscritos'],
    ['Horas certificadas', hoursText(ind?.signedHours ?? 0), 'soma dos assinados'],
    ['Assinados', nf(signed, 0), certificates ? `${pct(signed / certificates)} dos concluintes` : null],
    [
      'Aguardando / pendentes',
      `${nf(ind?.byStatus.inSigning ?? 0, 0)} / ${nf(ind?.byStatus.pending ?? 0, 0)}`,
      ind?.daysToSign === null || ind?.daysToSign === undefined ? null : `${nf(ind.daysToSign)} dia(s) até assinar, em média`,
    ],
  ];
  const gap = 10;
  const tileWidth = (contentWidth - 2 * gap) / 3;
  const tileHeight = 70;
  tiles.forEach(([label, value, note], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = MARGIN + col * (tileWidth + gap);
    const top = y - row * (tileHeight + gap);
    cover.drawRectangle({ x, y: top - tileHeight, width: tileWidth, height: tileHeight, color: TINT, borderColor: LINE, borderWidth: 0.5 });
    text(cover, fit(label.toUpperCase(), bold, 7.5, tileWidth - 20), x + 10, top - 18, 7.5, bold, MUTED);
    text(cover, fit(value, bold, 20, tileWidth - 20), x + 10, top - 44, 20, bold);
    if (note) text(cover, fit(note, regular, 7.5, tileWidth - 20), x + 10, top - 60, 7.5, regular, MUTED);
  });
  y -= 2 * tileHeight + gap + 30;
  const canceled = ind?.byStatus.canceled ?? 0;
  const summary = rows.length
    ? `A lista a seguir tem ${nf(rows.length, 0)} aluno(s) com certificado nesta edição${canceled ? ` (${nf(canceled, 0)} cancelado(s) não entram)` : ''}.`
    : 'Nenhum certificado nesta edição.';
  for (const line of wrap(summary, regular, 10, contentWidth)) {
    text(cover, line, MARGIN, y, 10, regular, MUTED);
    y -= 14;
  }

  // ------------------------------------------------------------------
  // Students table
  // ------------------------------------------------------------------
  const columns = [
    { title: 'Nº', width: 26, align: 'right' as const },
    { title: 'Aluno', width: 132 },
    { title: 'Conclusão', width: 58 },
    { title: 'Carga', width: 38, align: 'right' as const },
    { title: 'Situação', width: 92 },
    { title: 'Código', width: 90 },
    { title: 'Registro', width: contentWidth - 26 - 132 - 58 - 38 - 92 - 90 },
  ];
  const ROW = 17;
  const SIZE = 8.5;
  const PAD = 5;
  const tableTop = A4.height - MARGIN - 10;
  const tableBottom = MARGIN + 28;

  const header = (page: PDFPage): number => {
    text(page, fit(`${course.name} · ${edition.name}`, bold, 10, contentWidth), MARGIN, tableTop, 10, bold);
    let top = tableTop - 22;
    page.drawRectangle({ x: MARGIN, y: top - ROW + 4, width: contentWidth, height: ROW, color: BRAND });
    let x = MARGIN;
    for (const c of columns) {
      const w = bold.widthOfTextAtSize(c.title, SIZE);
      text(page, c.title, c.align === 'right' ? x + c.width - PAD - w : x + PAD, top - 8, SIZE, bold, rgb(1, 1, 1));
      x += c.width;
    }
    top -= ROW;
    return top;
  };

  if (rows.length > 0) {
    let page = pdf.addPage([A4.width, A4.height]);
    let top = header(page);
    const LINE_HEIGHT = 11;
    const nameWidth = columns[1].width - 2 * PAD;
    rows.forEach((r, i) => {
      // The name is not cut short: up to 3 lines (a 4th would only come
      // with an absurd name, and then the 3rd line ends in "…").
      const wrapped = wrap(r.name, regular, SIZE, nameWidth);
      const nameLines =
        wrapped.length <= 3 ? wrapped : [...wrapped.slice(0, 2), fit(wrapped.slice(2).join(' '), regular, SIZE, nameWidth)];
      const height = ROW + (nameLines.length - 1) * LINE_HEIGHT;
      if (top - height < tableBottom) {
        page = pdf.addPage([A4.width, A4.height]);
        top = header(page);
      }
      if (i % 2 === 1) page.drawRectangle({ x: MARGIN, y: top - height + 4, width: contentWidth, height, color: ZEBRA });
      const cells = [
        String(i + 1),
        null,
        brDate(r.completionDate),
        hoursText(r.hours),
        STATUS[r.status] ?? r.status,
        r.verificationCode,
        r.registrationLabel ?? '—',
      ];
      let x = MARGIN;
      columns.forEach((c, ci) => {
        if (ci === 1) {
          nameLines.forEach((line, li) => text(page, line, x + PAD, top - 8 - li * LINE_HEIGHT, SIZE));
        } else {
          const value = fit(cells[ci]!, regular, SIZE, c.width - 2 * PAD);
          const w = regular.widthOfTextAtSize(value, SIZE);
          text(page, value, c.align === 'right' ? x + c.width - PAD - w : x + PAD, top - 8, SIZE, regular, ci === 0 ? MUTED : INK);
        }
        x += c.width;
      });
      top -= height;
    });
  }

  // Footer of every page
  const stamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(now);
  const pages = pdf.getPages();
  pages.forEach((page, i) => {
    page.drawLine({ start: { x: MARGIN, y: MARGIN }, end: { x: A4.width - MARGIN, y: MARGIN }, thickness: 0.5, color: LINE });
    text(page, fit(`Central de Certificados · gerado em ${stamp} por ${options.generatedBy}`, regular, 7.5, contentWidth - 90), MARGIN, MARGIN - 14, 7.5, regular, MUTED);
    const label = `Página ${i + 1} de ${pages.length}`;
    text(page, label, A4.width - MARGIN - regular.widthOfTextAtSize(label, 7.5), MARGIN - 14, 7.5, regular, MUTED);
  });

  const bytes = await pdf.save();
  return {
    bytes,
    fileName: `relatorio-${slug(course.name) || 'curso'}-${slug(edition.name) || 'edicao'}.pdf`,
    rows: rows.length,
  };
}
