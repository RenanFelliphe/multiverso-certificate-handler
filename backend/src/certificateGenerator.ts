// certificateGenerator.ts
// Certificates of the standalone tools (CLI `generate`, "Emitir
// certificados" without the database), drawn by the template engine with
// the default template ("Certificado padrão Multiverso", built from
// config.ts — templates/defaultTemplate.ts) and the files in design/.
//
// The previous hand-written generator is kept in legacy/ only as the
// reference of the visual regression test.

import type { TemplateDocument } from '@certificados/template-engine';
import { buildDefaultDocument } from './templates/defaultTemplate';
import { prepareCertificate, renderPdf, type PreparedCertificate } from './templates/render';
import { LOCAL_BACKGROUND_ID, localResources, type TemplateResources } from './templates/resources';
import { studentSystemValues } from './templates/systemValues';
import type { Student } from './types';

let defaultDocument: TemplateDocument | null = null;
let resources: Promise<TemplateResources> | null = null;

async function setup(): Promise<{ doc: TemplateDocument; resources: TemplateResources }> {
  defaultDocument ??= buildDefaultDocument(LOCAL_BACKGROUND_ID);
  resources ??= localResources().load(defaultDocument);
  return { doc: defaultDocument, resources: await resources };
}

async function prepare(student: Student): Promise<{ prepared: PreparedCertificate; resources: TemplateResources }> {
  const { doc, resources } = await setup();
  return { prepared: prepareCertificate(doc, resources, { system: studentSystemValues(student) }), resources };
}

function assertPrintable(prepared: PreparedCertificate): void {
  if (prepared.problems.length > 0) {
    throw new Error(`${prepared.problems.join('; ')} — nome/curso longo demais para a área reservada; revise manualmente`);
  }
}

/**
 * Checks, without drawing, whether the student's certificate can be
 * printed (text fits, nothing empty). Throws the same error
 * `generateCertificate` would.
 */
export async function validateStudentLayout(student: Student): Promise<void> {
  assertPrintable((await prepare(student)).prepared);
}

/** One student's certificate PDF. Throws with a readable reason when it can't be printed. */
export async function generateCertificate(student: Student): Promise<Uint8Array> {
  const { prepared, resources } = await prepare(student);
  assertPrintable(prepared);
  return renderPdf([prepared], resources);
}

export interface BatchResult {
  /** Single PDF with the printable students, in order (null when none). */
  pdf: Uint8Array | null;
  printed: number[];
  failures: { index: number; reason: string }[];
}

/** Many students in ONE PDF (background and fonts embedded once). */
export async function generateCertificates(students: Student[]): Promise<BatchResult> {
  const ok: PreparedCertificate[] = [];
  const printed: number[] = [];
  const failures: BatchResult['failures'] = [];
  let res: TemplateResources | null = null;
  for (const [index, student] of students.entries()) {
    const { prepared, resources } = await prepare(student);
    res = resources;
    try {
      assertPrintable(prepared);
      ok.push(prepared);
      printed.push(index);
    } catch (err) {
      failures.push({ index, reason: (err as Error).message });
    }
  }
  return { pdf: ok.length && res ? await renderPdf(ok, res) : null, printed, failures };
}
