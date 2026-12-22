// batches/signedJob.ts
// Signed return (docs/banco-de-dados/design.md §12.3; plan B7, T10).
//
// When the PDF arrives (startSignedReturn), before anything is written:
//   1. qpdf removes the Certisign encryption;
//   2. the Certisign pages at the end (protocol + QR Code — how many
//      varies) are everything after the batch's certificate pages
//      (sum of page_count); there must be at least one, and the first of
//      them must say "PROTOCOLO DE ASSINATURA";
//   3. the first page of every certificate must carry the name printed
//      in the batch (compared by nameKey). Any mismatch → error with the
//      list; nothing is saved.
// Then, as a chunked job (25 certificates per part): each certificate's
// pages + ALL the Certisign pages → signed/{id}.pdf. Assembling saves the
// signed source and, in one transaction, marks the certificates and the
// batch as signed. If the job fails or is canceled, the files already
// uploaded are removed and nothing changes: sending the PDF again is safe.

import { PDFDocument } from 'pdf-lib';
import { normalizeForSearch } from '@certificados/page-planner';
import { audit } from '../audit';
import type { AuthUser } from '../auth';
import { readPageTexts } from '../certificateReader';
import { extractPages } from '../certificateWriter';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { JobEngine, JobHandler, PreparedJob } from '../jobs/engine';
import { PDF, sliceOf } from '../jobs/outputs';
import { nameKey } from '../nameNormalizer';
import { decryptPdfBytes } from '../pdfDecrypt';
import type { BatchJobDeps } from './generateJob';
import { batchMap, batchState, removeSignedFiles, signedPath, signedSourcePath } from './service';

const SOURCE = 'signed.pdf';
const MARKER = 'PROTOCOLO DE ASSINATURA';

export interface SignedCertificate {
  id: string;
  /** 1-based first page in the batch PDF. */
  firstPage: number;
  pageCount: number;
}

export interface SignedReturnInput {
  batchId: string;
  batchNumber: number;
  sourceFileName: string;
  totalPages: number;
  /** Certisign pages at the end (1-based, inclusive). */
  tail: { from: number; to: number };
  certificates: SignedCertificate[];
}

export interface SignedProblem {
  page: number | null;
  message: string;
}

/** Name compared without accents, case, spacing or punctuation (text extraction may glue words). */
const compact = (text: string) => nameKey(text).replace(/[\s'-]/g, '');

/**
 * Checks a signed PDF (text of each page) against the batch map. Pure: no
 * I/O, so the rules are easy to test.
 */
export function checkSignedPdf(
  texts: string[],
  map: { id: string; batchPage: number; pageCount: number; printedName: string }[]
): { tail: { from: number; to: number } | null; problems: SignedProblem[] } {
  const problems: SignedProblem[] = [];
  const certificatePages = map.reduce((sum, c) => sum + c.pageCount, 0);
  const protocolAt = texts.findIndex((t) => normalizeForSearch(t).includes(MARKER));

  if (texts.length <= certificatePages) {
    problems.push({
      page: null,
      message:
        texts.length < certificatePages
          ? `o PDF tem ${texts.length} página(s), mas o lote tem ${certificatePages} página(s) de certificados — é o PDF deste lote?`
          : `o PDF tem só as ${certificatePages} página(s) dos certificados: faltam as páginas finais do Certisign (protocolo de assinatura) — envie o PDF depois de assinado`,
    });
    return { tail: null, problems };
  }
  if (!normalizeForSearch(texts[certificatePages]).includes(MARKER)) {
    problems.push({
      page: certificatePages + 1,
      message:
        protocolAt === -1
          ? `nenhuma página tem o texto "${MARKER}": este não parece ser o PDF devolvido pelo Certisign`
          : `a página ${certificatePages + 1} deveria ser o protocolo do Certisign, mas ele começa na página ${protocolAt + 1} — o PDF tem páginas a mais ou a menos que o lote`,
    });
  }

  for (const certificate of map) {
    const text = texts[certificate.batchPage - 1] ?? '';
    if (!compact(text).includes(compact(certificate.printedName))) {
      problems.push({
        page: certificate.batchPage,
        message: `página ${certificate.batchPage}: deveria ser o certificado de ${certificate.printedName}, mas o nome não aparece nela`,
      });
    }
  }
  return { tail: { from: certificatePages + 1, to: texts.length }, problems };
}

/** Receives the signed PDF of a batch, checks it, and creates the job that saves each certificate. */
export async function startSignedReturn(
  db: Db,
  jobs: JobEngine,
  user: AuthUser,
  batchId: string,
  file: { bytes: Uint8Array; fileName: string },
  chunkSize: number
) {
  const batch = await batchState(db, batchId);
  if (batch.status === 'signed') throw new UserError(`o lote #${batch.number} já foi assinado`, 409, 'batch_signed');
  if (batch.status === 'canceled') throw new UserError(`o lote #${batch.number} foi cancelado`, 409, 'batch_canceled');
  if (!batch.mergedPath) throw new UserError('o PDF do lote ainda não foi gerado', 409, 'pdf_not_ready');
  const running = await jobs.latestForBatch(batchId, 'signed_return');
  if (running && ['pending', 'running', 'assembling'].includes(running.status)) {
    throw new UserError('o PDF assinado deste lote já está sendo processado', 409, 'signed_return_running', { job: running });
  }

  let decrypted: Buffer;
  try {
    decrypted = await decryptPdfBytes(file.bytes);
  } catch (err) {
    if ((err as Error).message.includes("'qpdf' command not found")) throw err;
    throw new UserError((err as Error).message, 422, 'invalid_pdf');
  }
  let texts: string[];
  try {
    texts = await readPageTexts(decrypted, file.fileName);
  } catch (err) {
    throw new UserError((err as Error).message, 422, 'invalid_pdf');
  }

  const map = await batchMap(db, batchId);
  if (map.length !== batch.certificateCount) {
    throw new UserError('o lote mudou enquanto o PDF era conferido; tente de novo', 409, 'batch_changed');
  }
  const { tail, problems } = checkSignedPdf(texts, map);
  if (problems.length > 0 || !tail) {
    throw new UserError(
      problems.length === 1 ? problems[0].message : `o PDF não confere com o lote #${batch.number} (${problems.length} problemas): nada foi gravado`,
      422,
      'signed_mismatch',
      { problems }
    );
  }

  const prepared: PreparedJob<SignedReturnInput> = {
    input: {
      batchId,
      batchNumber: batch.number,
      sourceFileName: file.fileName,
      totalPages: texts.length,
      tail,
      certificates: map.map((c) => ({ id: c.id, firstPage: c.batchPage, pageCount: c.pageCount })),
    },
    totalItems: map.length,
    chunkSize,
    partsTotal: Math.max(1, Math.ceil(map.length / chunkSize)),
    inputFiles: [{ name: SOURCE, bytes: decrypted, contentType: PDF }],
    batchId,
  };
  return jobs.create(user, 'signed_return', prepared);
}

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
const actorOf = (createdBy: string | null) => (createdBy ? { id: createdBy } : null);

export function signedReturnHandler(deps: Pick<BatchJobDeps, 'db' | 'certificateFiles'>): JobHandler<SignedReturnInput> {
  const { db, certificateFiles } = deps;

  async function assertOpen(batchId: string): Promise<void> {
    const batch = await batchState(db, batchId);
    if (batch.status !== 'awaiting_signature') {
      throw new UserError(`o lote não está mais aguardando assinatura (${batch.status === 'signed' ? 'assinado' : 'cancelado'})`, 409, 'batch_changed');
    }
  }

  return {
    kind: 'signed_return',
    retryable: false,
    shared: true,

    async processPart(job, index, files) {
      const { batchId, certificates, tail } = job.input;
      await assertOpen(batchId);
      const source = await PDFDocument.load(await files.input(SOURCE), { ignoreEncryption: true });
      const [start, end] = sliceOf(index, job.chunkSize, certificates.length);
      const tailPages = range(tail.from - 1, tail.to - tail.from + 1);
      const uploaded: string[] = [];
      for (const certificate of certificates.slice(start, end)) {
        const pages = [...range(certificate.firstPage - 1, certificate.pageCount), ...tailPages];
        await certificateFiles.put(signedPath(certificate.id), await extractPages(source, pages), PDF);
        uploaded.push(certificate.id);
      }
      return { file: null, summary: { uploaded: uploaded.length } };
    },

    async assemble(job, files) {
      const { batchId, certificates, tail, batchNumber } = job.input;
      await certificateFiles.put(signedSourcePath(batchId), await files.input(SOURCE), PDF);
      const ids = certificates.map((c) => c.id);
      await db.tx(async (tx) => {
        const batch = await batchState(tx, batchId, { lock: true });
        if (batch.status !== 'awaiting_signature') {
          throw new UserError('o lote não está mais aguardando assinatura', 409, 'batch_changed');
        }
        const signed = await tx.query<{ id: string }>(
          `update public.certificates
              set status = 'signed', signed_path = 'signed/' || id::text || '.pdf', signed_at = now()
            where signing_batch_id = $1 and status = 'in_signing' and id = any($2::uuid[])
            returning id`,
          [batchId, ids]
        );
        if (signed.length !== ids.length || signed.length !== batch.certificateCount) {
          throw new UserError('o lote mudou enquanto o PDF assinado era processado', 409, 'batch_changed');
        }
        await tx.query(
          `update public.signing_batches set status = 'signed', signed_source_path = $2, signed_at = now() where id = $1`,
          [batchId, signedSourcePath(batchId)]
        );
        await audit(tx, actorOf(job.createdBy), 'signing_batch.signed', 'signing_batch', batchId, {
          number: batchNumber,
          certificates: ids.length,
          certisignPages: tail.to - tail.from + 1,
          sourceFileName: job.input.sourceFileName,
        });
      });
      return {
        file: null,
        summary: { batchId, certificates: ids.length, certisignPages: tail.to - tail.from + 1, totalPages: job.input.totalPages },
      };
    },

    // Failed or canceled: remove what was uploaded, unless the batch got signed.
    async onAbort(job) {
      const batch = await batchState(db, job.input.batchId);
      if (batch.status === 'signed') return;
      await removeSignedFiles(certificateFiles, job.input.batchId, job.input.certificates.map((c) => c.id));
    },
  };
}
