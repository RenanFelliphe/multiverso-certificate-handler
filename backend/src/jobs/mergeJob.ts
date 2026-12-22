// jobs/mergeJob.ts
// Merge tool (docs/ferramentas-pdf/design.md §6) as a chunked job: the
// items joined in an explicit order, 10 items per part by default.
//
// An item is an uploaded file (`order` entry = its index; repeats =
// duplicated items; each distinct file is decrypted once at creation and
// stored once) or a certificate of the database (`{ certificate: id }`,
// plan F6): the signed PDF, or — not signed yet — drawn by its template
// when the part runs. Both can be mixed.

import { PDFDocument } from 'pdf-lib';
import { sanitizeFileName } from '@certificados/page-planner';
import { UserError } from '../errors';
import { decryptPdfBytes } from '../pdfDecrypt';
import { isUuid } from '../catalog/input';
import type { Db } from '../db';
import {
  MAX_TOOL_CERTIFICATES,
  certificateRenderer,
  certificatesPdf,
  selectCertificates,
  type CertificatePdfDeps,
} from '../tools/certificatePdfs';
import type { JobHandler, PreparedJob } from './engine';
import { PDF, joinPdfs, partFiles, sliceOf } from './outputs';

export interface MergeUpload {
  name: string;
  bytes: Uint8Array;
}

/** A line of the result: an uploaded file (its index) or a certificate. */
export type MergeEntry = number | { certificate: string; label: string; signed: boolean };

export interface MergeInput {
  /** The result, item by item. */
  sequence: MergeEntry[];
  names: string[];
  fileName: string;
  /** Size and pages of each uploaded file (history). Absent in jobs created before M10. */
  uploads?: { size: number; pages: number }[];
}

const inputName = (file: number) => `file-${file}.pdf`;

/** `certificados-unidos.pdf` unless a valid name is given; always ends in .pdf. */
export function mergeOutputName(requested: unknown): string {
  const raw = typeof requested === 'string' ? requested.trim().replace(/\.pdf$/i, '') : '';
  return `${sanitizeFileName(raw, 'certificados-unidos')}.pdf`;
}

function isCertificateEntry(value: unknown): value is { certificate: string } {
  return !!value && typeof value === 'object' && isUuid((value as { certificate?: unknown }).certificate);
}

export async function prepareMerge(
  files: MergeUpload[],
  order: unknown[] | undefined,
  outputName: unknown,
  chunkSize: number,
  db?: Db
): Promise<PreparedJob<MergeInput>> {
  const raw = order ?? files.map((_, i) => i);
  if (raw.length === 0) throw new UserError(files.length === 0 ? 'envie pelo menos um PDF' : 'a lista de arquivos está vazia');

  // Certificates of the database: checked now (exist, not canceled), drawn later.
  const certificateIds = raw.filter(isCertificateEntry).map((e) => e.certificate);
  const certificates = new Map<string, { label: string; signed: boolean }>();
  if (certificateIds.length > 0) {
    if (!db) throw new UserError('certificados do banco não estão disponíveis aqui');
    if (new Set(certificateIds).size > MAX_TOOL_CERTIFICATES) {
      throw new UserError(`no máximo ${MAX_TOOL_CERTIFICATES} certificados do banco por vez`, 422, 'too_many');
    }
    for (const item of await selectCertificates(db, { certificateIds }, { order: 'manual' })) {
      certificates.set(item.id, { label: item.fileName.split('/').pop()!, signed: item.status === 'signed' });
    }
  }

  const sequence: MergeEntry[] = raw.map((entry) => {
    if (isCertificateEntry(entry)) return { certificate: entry.certificate, ...certificates.get(entry.certificate)! };
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry >= files.length) {
      throw new UserError(`ordem inválida: o item ${JSON.stringify(entry)} não corresponde a nenhum arquivo enviado`);
    }
    return entry;
  });

  // Signed files come back encrypted; copying their pages without
  // decrypting would produce blank pages (see pdfDecrypt.ts).
  const inputFiles = [];
  const uploads: { size: number; pages: number }[] = files.map((f) => ({ size: f.bytes.length, pages: 0 }));
  const used = [...new Set(sequence.filter((e): e is number => typeof e === 'number'))].sort((a, b) => a - b);
  for (const i of used) {
    const file = files[i];
    try {
      const bytes = await decryptPdfBytes(file.bytes);
      uploads[i].pages = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
      inputFiles.push({ name: inputName(i), bytes, contentType: PDF });
    } catch (err) {
      if ((err as Error).message.includes("'qpdf' command not found")) throw err;
      throw new UserError(`"${file.name}": ${(err as Error).message}`);
    }
  }

  return {
    input: { sequence, names: files.map((f) => f.name), fileName: mergeOutputName(outputName), uploads },
    totalItems: sequence.length,
    chunkSize,
    partsTotal: Math.ceil(sequence.length / chunkSize),
    inputFiles,
  };
}

export function mergeHandler(deps?: CertificatePdfDeps): JobHandler<MergeInput> {
  const renderer = deps ? certificateRenderer(deps) : null;
  return {
    kind: 'tool_merge',

    async processPart(job, index, files) {
      const { sequence } = job.input;
      const [start, end] = sliceOf(index, job.chunkSize, sequence.length);
      const slice = sequence.slice(start, end);

      const ids = slice.filter((e) => typeof e !== 'number').map((e) => (e as { certificate: string }).certificate);
      const certificates = ids.length ? await renderer!.load(ids) : new Map();
      const problem = [...certificates.values()].find((c) => c.kind === 'problem');
      if (problem) {
        const entry = slice.find((e) => typeof e !== 'number' && e.certificate === problem.id) as { label: string };
        // Not a retryable glitch: the merged file would silently miss a certificate.
        throw new UserError(`"${entry.label}": ${problem.reason}`, 409, 'certificate_unavailable');
      }

      const loaded = new Map<number, PDFDocument>();
      const output = await PDFDocument.create();
      for (const entry of slice) {
        let source: PDFDocument;
        if (typeof entry === 'number') {
          let cached = loaded.get(entry);
          if (!cached) {
            cached = await PDFDocument.load(await files.input(inputName(entry)), { ignoreEncryption: true });
            loaded.set(entry, cached);
          }
          source = cached;
        } else {
          const pdf = await certificatesPdf([certificates.get(entry.certificate)!]);
          source = await PDFDocument.load(pdf!.bytes, { ignoreEncryption: true });
        }
        const pages = await output.copyPages(source, source.getPageIndices());
        pages.forEach((page) => output.addPage(page));
      }
      return { file: { bytes: await output.save(), contentType: PDF }, summary: { pages: output.getPageCount() } };
    },

    async assemble(job, files) {
      const pageCount = job.parts.reduce((sum, p) => sum + ((p.summary as { pages?: number })?.pages ?? 0), 0);
      const bytes = await joinPdfs(await partFiles(job.partsTotal, files.part));
      return {
        summary: { count: job.input.sequence.length, pageCount },
        file: { bytes, contentType: PDF, fileName: job.input.fileName },
      };
    },

    history(job, result) {
      const { sequence, names, fileName, uploads } = job.input;
      const used = [...new Set(sequence.filter((e): e is number => typeof e === 'number'))].sort((a, b) => a - b);
      const certificates = sequence.filter((e) => typeof e !== 'number').length;
      return {
        tool: 'merge',
        settings: {
          fileName,
          items: sequence.map((e) =>
            typeof e === 'number' ? { kind: 'file', name: names[e] } : { kind: 'certificate', id: e.certificate, label: e.label }
          ),
        },
        inputs: [
          ...used.map((i) => ({ name: names[i], size: uploads?.[i]?.size ?? null, pages: uploads?.[i]?.pages ?? null })),
          ...(certificates ? [{ name: 'Certificados do banco', certificates }] : []),
        ],
        summary: {
          items: sequence.length,
          pageCount: (result?.summary as { pageCount?: number } | undefined)?.pageCount ?? null,
        },
      };
    },
  };
}
