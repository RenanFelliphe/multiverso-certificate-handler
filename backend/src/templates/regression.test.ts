// Visual regression (docs/templates/plano-implementacao.md, T3): the
// default template drawn by the engine must print the same certificate as
// the generator used until M6 (legacy/). Both PDFs are rasterized with
// pdf.js and compared pixel by pixel.
//
// Tolerance: a pixel counts as different only if no pixel within 2 px
// (1.3 pt at this scale) in the other image is close to it. Expected
// residue: the new page is A4 (842 × 595) while template.pdf is
// 842.25 × 595.5 (the background is stretched by 0.08%), and between bold
// words the engine uses the bold space (the old code used the regular one,
// ~0.3 pt narrower).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { PDFParse } from 'pdf-parse';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { generateCertificate, generateCertificates, validateStudentLayout } from '../certificateGenerator';
import { parseStudentsCsv } from '../csvReader';
import * as legacy from '../legacy/certificateGenerator';
import type { Student } from '../types';
import { LEGACY_PAGE_TOP } from './defaultTemplate';
import { LEGACY_BACKGROUND_FILE } from './resources';

const SCALE = 1.5;
const RADIUS = 2;
const CHANNEL_TOLERANCE = 64;
const MAX_DIFFERENT = 0.001; // 0.1% of the pixels

interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

async function rasterize(pdf: Uint8Array): Promise<Raster> {
  const parser = new PDFParse({ data: pdf });
  const shot = await parser.getScreenshot({ scale: SCALE });
  await parser.destroy();
  const image = await loadImage(shot.pages[0].data);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
}

/** Share of pixels of `a` with no similar pixel within RADIUS in `b` (and vice versa). */
function differentShare(a: Raster, b: Raster): number {
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const distance = (p: Raster, i: number, q: Raster, j: number) =>
    Math.max(Math.abs(p.data[i] - q.data[j]), Math.abs(p.data[i + 1] - q.data[j + 1]), Math.abs(p.data[i + 2] - q.data[j + 2]));
  const missing = (p: Raster, q: Raster) => {
    let count = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * p.width + x) * 4;
        if (distance(p, i, q, (y * q.width + x) * 4) <= CHANNEL_TOLERANCE) continue;
        let found = false;
        for (let dy = -RADIUS; dy <= RADIUS && !found; dy++) {
          for (let dx = -RADIUS; dx <= RADIUS && !found; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy < 0 || xx < 0 || yy >= q.height || xx >= q.width) continue;
            found = distance(p, i, q, (yy * q.width + xx) * 4) <= CHANNEL_TOLERANCE;
          }
        }
        if (!found) count += 1;
      }
    }
    return count;
  };
  return Math.max(missing(a, b), missing(b, a)) / (width * height);
}

async function sampleStudents(): Promise<Student[]> {
  const { students } = await parseStudentsCsv(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'sample-students.csv')));
  return students;
}

describe('certificado padrão: regressão visual contra o gerador antigo', () => {
  it('a página do template.pdf é a que o template padrão supõe', async () => {
    const doc = await PDFDocument.load(fs.readFileSync(LEGACY_BACKGROUND_FILE));
    const box = doc.getPage(0).getMediaBox();
    assert.ok(Math.abs(box.y + box.height - LEGACY_PAGE_TOP) < 1e-3);
  });

  it('os 5 alunos do CSV de exemplo saem iguais', { timeout: 120_000 }, async () => {
    const students = await sampleStudents();
    assert.equal(students.length, 5);
    for (const student of students) {
      const [before, after] = await Promise.all([
        rasterize(await legacy.generateCertificate(student)),
        rasterize(await generateCertificate(student)),
      ]);
      const share = differentShare(before, after);
      assert.ok(share <= MAX_DIFFERENT, `${student.name}: ${(share * 100).toFixed(3)}% dos pixels diferentes`);
    }
  });

  it('nome/curso longo demais continua virando problema, como antes', async () => {
    const base = { hours: '8', completionDate: '7 de agosto de 2026' };
    const cases: Student[] = [
      { ...base, name: 'Ana Lima', course: 'Excel' },
      {
        ...base,
        name: 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo Bragança',
        course: 'Formação Continuada em Inteligência Artificial Generativa Aplicada à Educação Básica e ao Ensino Médio Integrado',
      },
      {
        ...base,
        name: 'Maria Aparecida dos Santos Cavalcante de Albuquerque Figueiredo Bragança Orleans e Silva',
        course:
          'Formação Continuada em Inteligência Artificial Generativa Aplicada à Educação Básica, ao Ensino Médio Integrado e à Educação Profissional e Tecnológica dos Institutos Federais',
      },
    ];
    for (const student of cases) {
      const failsBefore = await legacy.validateStudentLayout(student).then(() => false, () => true);
      const failsNow = await validateStudentLayout(student).then(() => false, () => true);
      assert.equal(failsNow, failsBefore, `${student.course.length} caracteres de curso`);
    }
    await assert.rejects(validateStudentLayout(cases[2]), /Parágrafo principal: o texto não cabe/);
  });

  it('lote num único PDF: uma página por aluno, fundo embutido uma vez', async () => {
    const students = await sampleStudents();
    const batch = await generateCertificates(students);
    assert.deepEqual(batch.failures, []);
    const doc = await PDFDocument.load(batch.pdf!);
    assert.equal(doc.getPageCount(), 5);
    const single = await generateCertificate(students[0]);
    // 5 pages cost far less than 5 separate files (the background is shared)
    assert.ok(batch.pdf!.length < single.length * 2, `${batch.pdf!.length} bytes para 5 × ${single.length}`);
  });
});
