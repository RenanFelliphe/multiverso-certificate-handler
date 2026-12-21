// jobs/mergeJob.ts
// Merge tool (docs/ferramentas-pdf/design.md §6) as a chunked job: the
// uploaded PDFs joined in an explicit order (`order` = indices into the
// files, repeats = duplicated items), 10 items per part by default. Each
// distinct file is decrypted once at creation and stored once.

import { PDFDocument } from 'pdf-lib';
import { sanitizeFileName } from '@certificados/page-planner';
import { UserError } from '../errors';
import { decryptPdfBytes } from '../pdfDecrypt';
import type { JobHandler, PreparedJob } from './engine';
import { PDF, joinPdfs, partFiles, sliceOf } from './outputs';

export interface MergeUpload {
  name: string;
  bytes: Uint8Array;
}

export interface MergeInput {
  /** The result, item by item: which uploaded file. */
  sequence: number[];
  names: string[];
  fileName: string;
}

const inputName = (file: number) => `file-${file}.pdf`;

/** `certificados-unidos.pdf` unless a valid name is given; always ends in .pdf. */
export function mergeOutputName(requested: unknown): string {
  const raw = typeof requested === 'string' ? requested.trim().replace(/\.pdf$/i, '') : '';
  return `${sanitizeFileName(raw, 'certificados-unidos')}.pdf`;
}

export async function prepareMerge(
  files: MergeUpload[],
  order: number[] | undefined,
  outputName: unknown,
  chunkSize: number
): Promise<PreparedJob<MergeInput>> {
  if (files.length === 0) throw new UserError('envie pelo menos um PDF');
  const sequence = order ?? files.map((_, i) => i);
  if (sequence.length === 0) throw new UserError('a lista de arquivos está vazia');
  for (const i of sequence) {
    if (!Number.isInteger(i) || i < 0 || i >= files.length) {
      throw new UserError(`ordem inválida: o item ${String(i)} não corresponde a nenhum arquivo enviado`);
    }
  }

  // Signed files come back encrypted; copying their pages without
  // decrypting would produce blank pages (see pdfDecrypt.ts).
  const inputFiles = [];
  for (const i of [...new Set(sequence)].sort((a, b) => a - b)) {
    const file = files[i];
    try {
      const bytes = await decryptPdfBytes(file.bytes);
      await PDFDocument.load(bytes, { ignoreEncryption: true });
      inputFiles.push({ name: inputName(i), bytes, contentType: PDF });
    } catch (err) {
      if ((err as Error).message.includes("'qpdf' command not found")) throw err;
      throw new UserError(`"${file.name}": ${(err as Error).message}`);
    }
  }

  return {
    input: { sequence, names: files.map((f) => f.name), fileName: mergeOutputName(outputName) },
    totalItems: sequence.length,
    chunkSize,
    partsTotal: Math.ceil(sequence.length / chunkSize),
    inputFiles,
  };
}

export const mergeHandler: JobHandler<MergeInput> = {
  kind: 'tool_merge',

  async processPart(job, index, files) {
    const { sequence } = job.input;
    const [start, end] = sliceOf(index, job.chunkSize, sequence.length);
    const loaded = new Map<number, PDFDocument>();
    const output = await PDFDocument.create();
    for (const file of sequence.slice(start, end)) {
      let source = loaded.get(file);
      if (!source) {
        source = await PDFDocument.load(await files.input(inputName(file)), { ignoreEncryption: true });
        loaded.set(file, source);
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
};
