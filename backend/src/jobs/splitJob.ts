// jobs/splitJob.ts
// Split tool (docs/ferramentas-pdf/design.md §5) as a chunked job.
//
// Creation does what needs the whole document once: decrypts it, reads the
// text (only for the Certisign detection / name recognition), plans the
// split with @certificados/page-planner and names the files — the same
// plan the screen previews. The decrypted PDF goes to the bucket once; each
// part (≈50 source pages) copies its pages from there.

import { PDFDocument } from 'pdf-lib';
import {
  baseNameOf,
  hasDetections,
  nameFiles,
  planSplit,
  resolveDetections,
  singleOutputName,
  type Detection,
  type SplitConfig,
} from '@certificados/page-planner';
import { readPageTexts, recognizeNameCourse } from '../certificateReader';
import { extractPages } from '../certificateWriter';
import { UserError } from '../errors';
import { decryptPdfBytes } from '../pdfDecrypt';
import type { JobHandler, PreparedJob } from './engine';
import { PDF, ZIP, joinPdfs, joinZips, partFiles, zipOf } from './outputs';

const SOURCE = 'source.pdf';

export interface SplitFileSummary {
  n: number;
  fileName: string;
  pages: number[];
  label: string;
  kind: 'group' | 'attached';
  recognized: { name: string; course: string } | null;
}

export interface SplitInput {
  sourceFileName: string;
  output: 'zip' | 'single';
  totalPages: number;
  files: SplitFileSummary[];
  /** Per part: indices into `files` (zip) or source pages (single). */
  partPlan: number[][];
  detections: Detection[];
  warnings: string[];
  /** The configuration as sent (history: "repetir"). Absent in jobs created before M10. */
  config?: SplitConfig;
  sourceSize?: number;
}

export interface SplitOptions {
  /**
   * Who a page belongs to (naming "recognize"). Default: the paragraph of
   * the current template (`recognizeNameCourse`); the API passes the
   * database lookup (tools/recognizer.ts) in front of it.
   */
  recognize?: (pageText: string) => { name: string; course: string } | null;
}

/** Number of pages, without extracting the text (cheaper). */
async function countPages(bytes: Uint8Array): Promise<number> {
  try {
    return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch (err) {
    throw new UserError(`o arquivo enviado não é um PDF válido: ${(err as Error).message}`);
  }
}

/** Groups consecutive items so that each group has at most `limit` pages (≥ 1 item). */
export function groupByPages(pageCounts: number[], limit: number): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  let pages = 0;
  pageCounts.forEach((count, i) => {
    if (current.length > 0 && pages + count > limit) {
      groups.push(current);
      current = [];
      pages = 0;
    }
    current.push(i);
    pages += count;
  });
  if (current.length > 0) groups.push(current);
  return groups;
}

export async function prepareSplit(
  bytes: Uint8Array,
  sourceFileName: string,
  config: SplitConfig,
  chunkPages: number,
  options: SplitOptions = {}
): Promise<PreparedJob<SplitInput>> {
  const recognize = options.recognize ?? recognizeNameCourse;
  let decrypted: Buffer;
  try {
    decrypted = await decryptPdfBytes(bytes);
  } catch (err) {
    if ((err as Error).message.includes("'qpdf' command not found")) throw err;
    throw new UserError((err as Error).message);
  }

  const needsText = hasDetections(config) || config.naming.kind === 'recognize';
  const texts = needsText ? await readPageTexts(decrypted) : null;
  const totalPages = texts ? texts.length : await countPages(decrypted);

  const { config: resolved, detections } = texts ? resolveDetections(config, texts) : { config, detections: [] };
  const plan = planSplit(totalPages, resolved);
  if (!plan.ok) throw new UserError(plan.errors.join('; '), 422);

  const named = nameFiles(plan, resolved.naming, {
    sourceFileName,
    recognize: texts ? (file) => recognize(texts[file.contentPages[0] - 1] ?? '') : undefined,
  });

  const single = plan.output === 'single';
  const singleName = singleOutputName(sourceFileName);
  const files: SplitFileSummary[] = named.files.map((f) => ({
    n: f.n,
    fileName: single ? singleName : f.fileName,
    pages: f.pages,
    label: f.label,
    kind: f.kind,
    recognized: f.recognized,
  }));

  let partPlan: number[][];
  if (single) {
    const pages = plan.singlePages;
    partPlan = [];
    for (let i = 0; i < pages.length; i += chunkPages) partPlan.push(pages.slice(i, i + chunkPages));
  } else {
    partPlan = groupByPages(
      files.map((f) => f.pages.length),
      chunkPages
    );
  }

  return {
    input: {
      sourceFileName,
      output: plan.output,
      totalPages,
      files,
      partPlan,
      detections,
      warnings: [...plan.warnings, ...(single ? [] : named.warnings)],
      config,
      sourceSize: bytes.length,
    },
    totalItems: single ? plan.singlePages.length : files.length,
    chunkSize: chunkPages,
    partsTotal: partPlan.length,
    inputFiles: [{ name: SOURCE, bytes: decrypted, contentType: PDF }],
  };
}

const toIndices = (pages: number[]) => pages.map((page) => page - 1);

export const splitHandler: JobHandler<SplitInput> = {
  kind: 'tool_split',

  async processPart(job, index, files) {
    const source = await PDFDocument.load(await files.input(SOURCE), { ignoreEncryption: true });
    const items = job.input.partPlan[index];
    if (job.input.output === 'single') {
      return { file: { bytes: await extractPages(source, toIndices(items)), contentType: PDF } };
    }
    const entries = [];
    for (const i of items) {
      const file = job.input.files[i];
      entries.push({ name: file.fileName, bytes: await extractPages(source, toIndices(file.pages)) });
    }
    return { file: { bytes: await zipOf(entries), contentType: ZIP } };
  },

  async assemble(job, files) {
    const { sourceFileName, output, totalPages, detections, warnings } = job.input;
    const parts = await partFiles(job.partsTotal, files.part);
    const summary = { fileName: sourceFileName, totalPages, output, files: job.input.files, detections, warnings };
    return {
      summary,
      file:
        output === 'single'
          ? { bytes: await joinPdfs(parts), contentType: PDF, fileName: singleOutputName(sourceFileName) }
          : { bytes: await joinZips(parts), contentType: ZIP, fileName: `${baseNameOf(sourceFileName)}-separado.zip` },
    };
  },

  history(job) {
    const { sourceFileName, sourceSize, totalPages, output, files, warnings, detections, config } = job.input;
    return {
      tool: 'split',
      settings: { config: config ?? null, sourceFileName },
      inputs: [{ name: sourceFileName, size: sourceSize ?? null, pages: totalPages }],
      summary: {
        output,
        files: output === 'single' ? 1 : files.length,
        recognized: files.filter((f) => f.recognized).length,
        warnings: warnings.slice(0, 50),
        detections,
      },
    };
  },
};
