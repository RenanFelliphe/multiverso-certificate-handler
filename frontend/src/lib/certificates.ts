// Consultation API (M8): certificates (backend/src/certificates/routes.ts),
// global search, student timeline and merge, reversible deletion
// (backend/src/catalog/routes.ts).

import { json, jsonBody, type Download } from "./api";
import type { Student } from "./catalog";

export type CertificateStatus = "pending" | "in_signing" | "signed" | "canceled";

export interface CertificateSummary {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail: string | null;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  status: CertificateStatus;
  verificationCode: string;
  registrationLabel: string | null;
  completionDate: string;
  hours: number;
  hoursOverride: number | null;
  batch: { id: string; number: number } | null;
  signedAt: string | null;
  canceledAt: string | null;
  replacesId: string | null;
  replacedById: string | null;
  createdAt: string;
}

export interface HistoryEvent {
  at: string;
  action: string;
  label: string;
  by: string | null;
  details: Record<string, unknown>;
  link: { kind: "batch" | "certificate" | "import" | "student"; id: string } | null;
}

export interface CertificateDetail extends CertificateSummary {
  sourceData: Record<string, unknown>;
  printed: { name: string; course: string; hours: number; date: string; variables: Record<string, unknown> | null } | null;
  templateVersion: { id: string; templateId: string; templateName: string; version: number } | null;
  import: { id: string; fileName: string; createdAt: string; by: string | null } | null;
  cancel: { at: string; by: string | null; reason: string | null } | null;
  signed: boolean;
  createdBy: string | null;
  updatedAt: string;
  history: HistoryEvent[];
}

export interface CertificatePage {
  items: CertificateSummary[];
  total: number;
  page: number;
  pageSize: number;
  byStatus: Record<CertificateStatus, number>;
}

export type CertificateFilters = Partial<
  Record<"q" | "course" | "edition" | "student" | "status" | "batch" | "import" | "from" | "to" | "order", string>
> & { page?: number; pageSize?: number };

export function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function listCertificates(filters: CertificateFilters): Promise<CertificatePage> {
  return json(`/api/certificates${query(filters)}`);
}

export function getCertificate(id: string): Promise<CertificateDetail> {
  return json(`/api/certificates/${id}`);
}

export function updateCertificate(
  id: string,
  patch: { hoursOverride?: number | string | null; completionDate?: string }
): Promise<CertificateDetail> {
  return json(`/api/certificates/${id}`, jsonBody("PATCH", patch));
}

export function cancelCertificate(id: string, reason: string): Promise<CertificateDetail> {
  return json(`/api/certificates/${id}/cancel`, jsonBody("POST", { reason }));
}

/** Returns the new certificate (the second copy). */
export function reissueCertificate(id: string, reason: string): Promise<CertificateDetail> {
  return json(`/api/certificates/${id}/reissue`, jsonBody("POST", { reason }));
}

export function certificateDownload(id: string): Promise<Download> {
  return json(`/api/certificates/${id}/download`);
}

/** Opens the signed PDF download (short-lived link). */
export async function downloadCertificate(id: string): Promise<void> {
  window.location.href = (await certificateDownload(id)).url;
}

// ---------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------

export interface SearchResults {
  q: string;
  students: { id: string; name: string; detail: string | null; via: string | null }[];
  courses: { id: string; name: string; active: boolean }[];
  editions: { id: string; name: string; courseId: string; courseName: string; status: "open" | "closed" }[];
  certificates: { id: string; code: string; studentName: string; courseName: string; editionName: string; status: CertificateStatus }[];
}

export function search(q: string, signal?: AbortSignal): Promise<SearchResults> {
  return json(`/api/search${query({ q })}`, { signal });
}

// ---------------------------------------------------------------------
// Student: timeline and merge
// ---------------------------------------------------------------------

export interface TimelineEvent extends HistoryEvent {
  certificateId: string | null;
}

export async function studentTimeline(id: string): Promise<TimelineEvent[]> {
  return (await json<{ items: TimelineEvent[] }>(`/api/students/${id}/timeline`)).items;
}

export interface MergePreview {
  kept: Student;
  removed: Student;
  moving: number;
  conflicts: { editionId: string; editionName: string; courseName: string }[];
  newAliases: string[];
  aliasSkipped: string | null;
  filled: string[];
}

export function mergePreview(keptId: string, removedId: string): Promise<MergePreview> {
  return json(`/api/students/${keptId}/merge-preview${query({ other: removedId })}`);
}

export function mergeStudents(keptId: string, removedId: string): Promise<Student> {
  return json(`/api/students/${keptId}/merge`, jsonBody("POST", { studentId: removedId }));
}

// ---------------------------------------------------------------------
// Reversible deletion (owner)
// ---------------------------------------------------------------------

export type DeletableKind = "student" | "course" | "edition";
const PATHS: Record<DeletableKind, string> = { student: "students", course: "courses", edition: "editions" };

export function deleteItem(kind: DeletableKind, id: string): Promise<{ id: string; deletedAt: string }> {
  return json(`/api/${PATHS[kind]}/${id}`, { method: "DELETE" });
}

export function restoreItem(kind: DeletableKind, id: string): Promise<{ id: string }> {
  return json(`/api/${PATHS[kind]}/${id}/restore`, { method: "POST" });
}

export interface DeletedItem {
  kind: DeletableKind;
  id: string;
  name: string;
  /** E-mail of a student, course of an edition. */
  context: string | null;
  /** Course of an edition. */
  courseId: string | null;
  deletedAt: string;
  deletedBy: string | null;
  deletedById: string | null;
  certificates: number;
  /** Editions hidden along with a deleted course. */
  editions: number;
}

export interface DeletedPage {
  items: DeletedItem[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<DeletableKind, number>;
  deleters: { id: string; name: string }[];
}

export type DeletedFilters = Partial<Record<"kind" | "q" | "by" | "from" | "to" | "page", string>>;

export function listDeleted(filters: DeletedFilters = {}): Promise<DeletedPage> {
  return json(`/api/deleted${query(filters)}`);
}

// ---------------------------------------------------------------------

export function statusTone(status: CertificateStatus): "neutral" | "good" | "muted" | "warn" {
  return status === "signed" ? "good" : status === "canceled" ? "muted" : status === "in_signing" ? "warn" : "neutral";
}
