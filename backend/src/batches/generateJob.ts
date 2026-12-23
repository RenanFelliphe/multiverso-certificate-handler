// batches/generateJob.ts
// The single PDF of a signing batch as a chunked job (docs/arquitetura/design.md §1):
// 25 certificates per part (JOB_CHUNK_GENERATE), each part drawn as ONE
// PDF; assembling joins them into batches/{id}/merged.pdf (bucket
// `certificates`).
//
// Every certificate is drawn from what was frozen when the batch was
// created — template version and printed_variables — so the PDF is
// exactly what the database says was sent to be signed.
//
// A failure that exhausts the attempts cancels the batch (design §12.2):
// the certificates go back to pending and a new batch can be created.
// That's why the job can't be continued ("tentar de novo") nor canceled
// through the job routes (canceling the batch is an owner action).

import { PDFDocument } from 'pdf-lib';
import { layoutDocument, type TemplateDocument } from '@certificados/template-engine';
import { audit } from '../audit';
import type { Db } from '../db';
import type { FileStore } from '../fileStore';
import type { JobEngine, JobHandler, PreparedJob } from '../jobs/engine';
import { PDF, joinPdfs, partFiles, sliceOf } from '../jobs/outputs';
import { PdfEmbeds, paintPages } from '../templates/pdfPainter';
import type { ResourceLoader, TemplateResources } from '../templates/resources';
import { versionDocuments } from '../templates/service';
import type { AuthUser } from '../auth';
import { UserError } from '../errors';
import { batchMap, batchState, cancelBatchTx, mergedPath } from './service';

export interface BatchGenerateInput {
  batchId: string;
  batchNumber: number;
  /** In PDF order. */
  certificateIds: string[];
  pageCount: number;
}

export interface BatchJobDeps {
  db: Db;
  /** Bucket `certificates`. */
  certificateFiles: FileStore;
  resources: ResourceLoader;
}

const actorOf = (createdBy: string | null) => (createdBy ? { id: createdBy } : null);

/** Creates the generation job of a batch, or returns the one still running. */
export async function startBatchGeneration(db: Db, jobs: JobEngine, user: AuthUser, batchId: string, chunkSize: number) {
  const batch = await batchState(db, batchId);
  const latest = await jobs.latestForBatch(batchId, 'batch_generate');
  if (latest && (batch.mergedPath || ['pending', 'running', 'assembling'].includes(latest.status))) return latest;
  if (batch.status !== 'awaiting_signature') throw new UserError('o lote não está aguardando assinatura', 409, 'batch_not_open');
  if (batch.mergedPath) throw new UserError('o PDF do lote já foi gerado', 409, 'pdf_ready');
  const map = await batchMap(db, batchId);
  const prepared: PreparedJob<BatchGenerateInput> = {
    input: { batchId, batchNumber: batch.number, certificateIds: map.map((c) => c.id), pageCount: batch.pageCount },
    totalItems: map.length,
    chunkSize,
    partsTotal: Math.max(1, Math.ceil(map.length / chunkSize)),
    batchId,
  };
  return jobs.create(user, 'batch_generate', prepared);
}

export function batchGenerateHandler(deps: BatchJobDeps): JobHandler<BatchGenerateInput> {
  const { db, certificateFiles, resources } = deps;
  const documents = new Map<string, TemplateDocument>();
  const loaded = new Map<string, Promise<TemplateResources>>();

  async function documentsOf(versionIds: string[]): Promise<Map<string, TemplateDocument>> {
    const missing = versionIds.filter((id) => !documents.has(id));
    if (missing.length > 0) for (const [id, doc] of await versionDocuments(db, missing)) documents.set(id, doc);
    return documents;
  }
  function resourcesOf(versionId: string, doc: TemplateDocument): Promise<TemplateResources> {
    let found = loaded.get(versionId);
    if (!found) {
      found = resources.load(doc);
      found.catch(() => loaded.delete(versionId));
      loaded.set(versionId, found);
    }
    return found;
  }

  return {
    kind: 'batch_generate',
    retryable: false,
    cancelable: false,
    shared: true,

    async processPart(job, index) {
      const { batchId, certificateIds } = job.input;
      const [start, end] = sliceOf(index, job.chunkSize, certificateIds.length);
      const ids = certificateIds.slice(start, end);
      const rows = await db.query<{
        id: string;
        status: string;
        signing_batch_id: string | null;
        template_version_id: string | null;
        page_count: number;
        printed_variables: Record<string, string> | string;
      }>(
        `select id, status, signing_batch_id, template_version_id, page_count, printed_variables
           from public.certificates where id = any($1::uuid[])`,
        [ids]
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (ids.some((id) => byId.get(id)?.status !== 'in_signing' || byId.get(id)?.signing_batch_id !== batchId)) {
        throw new UserError('o lote foi cancelado ou alterado enquanto o PDF era gerado', 409, 'batch_changed');
      }
      const docs = await documentsOf(rows.flatMap((r) => (r.template_version_id ? [r.template_version_id] : [])));

      const pdf = await PDFDocument.create();
      pdf.setProducer('Certificados Multiverso');
      pdf.setCreator('Certificados Multiverso');
      const embeds = new Map<string, PdfEmbeds>();
      let pages = 0;
      for (const id of ids) {
        const row = byId.get(id)!;
        const versionId = row.template_version_id;
        const doc = versionId ? docs.get(versionId) : undefined;
        if (!doc || !versionId) throw new UserError('o template de um certificado do lote foi excluído; cancele o lote e gere de novo', 409, 'template_deleted');
        const res = await resourcesOf(versionId, doc);
        const values = typeof row.printed_variables === 'string' ? JSON.parse(row.printed_variables) : row.printed_variables;
        const layout = layoutDocument(doc, { fonts: res.fonts, values: values ?? {}, assets: res.assets });
        if (layout.pages.length !== row.page_count) {
          throw new Error(`o certificado ${id} tem ${layout.pages.length} página(s); o lote registrou ${row.page_count}`);
        }
        let embed = embeds.get(versionId);
        if (!embed) {
          embed = new PdfEmbeds(pdf, res);
          embeds.set(versionId, embed);
        }
        await paintPages(embed, layout.pages);
        pages += layout.pages.length;
      }
      return { file: { bytes: await pdf.save(), contentType: PDF }, summary: { certificates: ids.length, pages } };
    },

    async assemble(job, files) {
      const { batchId, pageCount, certificateIds } = job.input;
      const merged = await joinPdfs(await partFiles(job.partsTotal, files.part));
      const total = (await PDFDocument.load(merged)).getPageCount();
      if (total !== pageCount) throw new Error(`o PDF ficou com ${total} páginas; o lote tem ${pageCount}`);
      const path = mergedPath(batchId);
      await certificateFiles.put(path, merged, PDF);
      await db.tx(async (tx) => {
        const updated = await tx.query(
          `update public.signing_batches set merged_path = $2, merged_size = $3
            where id = $1 and status = 'awaiting_signature' returning id`,
          [batchId, path, merged.length]
        );
        if (updated.length === 0) throw new UserError('o lote foi cancelado enquanto o PDF era gerado', 409, 'batch_changed');
        await audit(tx, actorOf(job.createdBy), 'signing_batch.pdf_generated', 'signing_batch', batchId, {
          number: job.input.batchNumber,
          pages: total,
          size: merged.length,
        });
      });
      return { file: null, summary: { batchId, certificates: certificateIds.length, pages: total, size: merged.length } };
    },

    // Failed for good → the batch is canceled (certificates back to pending).
    async onAbort(job) {
      const { batchId } = job.input;
      await db.tx(async (tx) => {
        const batch = await batchState(tx, batchId, { lock: true });
        if (batch.status !== 'awaiting_signature' || batch.mergedPath) return;
        await cancelBatchTx(tx, actorOf(job.createdBy), batchId, `falha ao gerar o PDF do lote: ${job.error ?? 'erro desconhecido'}`, {
          automatic: true,
        });
      });
      await certificateFiles.remove([mergedPath(batchId)]).catch(() => {});
    },
  };
}
