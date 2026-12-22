// Signing batches API (backend/src/batches/routes.ts): pending
// certificates, create a batch, its single PDF (chunked job), the signed
// return (chunked job) and cancel (owner).

import { json, jsonBody, type Download, type JobView } from "./api";

export type BatchStatus = "awaiting_signature" | "signed" | "canceled";

export const BATCH_STATUS: Record<BatchStatus, string> = {
  awaiting_signature: "Aguardando assinatura",
  signed: "Assinado",
  canceled: "Cancelado",
};

export interface Candidate {
  id: string;
  studentName: string;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  completionDate: string;
  hours: number;
  registrationLabel: string | null;
  importedAt: string;
}

export interface CandidateEdition {
  id: string;
  name: string;
  startsOn: string;
  courseId: string;
  courseName: string;
  count: number;
  template: { id: string; name: string; version: number } | null;
  problem: string | null;
}

export interface BatchSummary {
  id: string;
  number: number;
  status: BatchStatus;
  certificateCount: number;
  pageCount: number;
  pdfReady: boolean;
  mergedSize: number | null;
  courses: { name: string; count: number }[];
  createdAt: string;
  createdBy: string | null;
  signedAt: string | null;
  canceledAt: string | null;
  canceledBy: string | null;
  cancelReason: string | null;
}

export interface BatchCertificate {
  id: string;
  batchPage: number;
  pageCount: number;
  studentName: string;
  courseName: string;
  editionName: string;
  registrationLabel: string | null;
  verificationCode: string;
  status: string;
  signed: boolean;
}

export interface BatchDetail extends BatchSummary {
  certificates: BatchCertificate[];
  jobs: { generation: JobView | null; signedReturn: JobView | null };
}

export interface BatchProblem {
  certificateId: string;
  studentName: string;
  courseName: string;
  editionName: string;
  problem: string;
}

export interface SignedProblem {
  page: number | null;
  message: string;
}

export function listCandidates(): Promise<{ items: Candidate[]; editions: CandidateEdition[] }> {
  return json("/api/signing-batches/candidates");
}

export function listBatches(status?: BatchStatus): Promise<BatchSummary[]> {
  return json<{ items: BatchSummary[] }>(`/api/signing-batches${status ? `?status=${status}` : ""}`).then((r) => r.items);
}

export function createBatch(certificateIds: string[]): Promise<{ batch: { id: string; number: number }; job: JobView | null }> {
  return json("/api/signing-batches", jsonBody("POST", { certificateIds }));
}

export function getBatch(id: string): Promise<BatchDetail> {
  return json(`/api/signing-batches/${id}`);
}

export function startBatchPdf(id: string): Promise<JobView> {
  return json(`/api/signing-batches/${id}/pdf`, { method: "POST" });
}

export function mergedDownload(id: string): Promise<Download> {
  return json(`/api/signing-batches/${id}/merged`);
}

export function signedDownload(id: string, certificateId: string): Promise<Download> {
  return json(`/api/signing-batches/${id}/certificates/${certificateId}/signed`);
}

export function sendSignedPdf(id: string, file: File): Promise<JobView> {
  const body = new FormData();
  body.append("file", file);
  return json(`/api/signing-batches/${id}/signed`, { method: "POST", body });
}

export function cancelBatch(id: string, reason: string): Promise<BatchDetail> {
  return json(`/api/signing-batches/${id}/cancel`, jsonBody("POST", { reason }));
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** Pill of a batch: generating the PDF, awaiting signature, signed, canceled. */
export function batchTone(batch: Pick<BatchSummary, "status" | "pdfReady">): "neutral" | "good" | "muted" | "warn" {
  if (batch.status === "signed") return "good";
  if (batch.status === "canceled") return "muted";
  return batch.pdfReady ? "neutral" : "warn";
}

export function batchLabel(batch: Pick<BatchSummary, "status" | "pdfReady">): string {
  if (batch.status === "awaiting_signature" && !batch.pdfReady) return "Gerando o PDF";
  return BATCH_STATUS[batch.status];
}
