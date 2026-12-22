// M10 API: tools with the database, history, presets, preview recognition
// and list exports (backend/src/tools/routes.ts, server.ts job routes).

import type { SplitConfig } from "@certificados/page-planner";
import { json, jsonBody, request, type Download, type GenerateFormat, type GenerateResponse, type JobView } from "./api";
import { query } from "./certificates";

export type ToolKind = "generate" | "split" | "merge" | "bulk_download";

export const TOOL_LABELS: Record<ToolKind, string> = {
  generate: "Gerar PDFs",
  split: "Separar PDF",
  merge: "Agrupar PDFs",
  bulk_download: "Download em massa",
};

// ---------------------------------------------------------------------
// Jobs over certificates of the database
// ---------------------------------------------------------------------

export type CertificateOrder = "name" | "course" | "manual";

/** Filters as GET /api/certificates takes them. */
export type CertificateSelectionFilters = Partial<Record<"q" | "course" | "edition" | "student" | "status" | "from" | "to", string>>;

export interface DbGenerateRequest {
  format: GenerateFormat;
  order: CertificateOrder;
  certificateIds?: string[];
  filters?: CertificateSelectionFilters;
}

export interface DbGenerateResponse extends GenerateResponse {
  successes: { name: string; course: string; edition?: string; fileName: string; signed?: boolean }[];
  signed?: number;
}

export function startDbGenerateJob(req: DbGenerateRequest): Promise<JobView<DbGenerateResponse>> {
  return json("/api/jobs/generate", jsonBody("POST", { source: "database", ...req }));
}

export interface BulkDownloadResponse {
  successes: { name: string; fileName: string }[];
  failures: { name: string; course: string; reason: string }[];
  download: Download | null;
}

export function startBulkDownload(scope: { course?: string; edition?: string }): Promise<JobView<BulkDownloadResponse>> {
  return json("/api/jobs/bulk-download", jsonBody("POST", scope));
}

/** A line of the merge: an uploaded file (index into `files`) or a certificate of the database. */
export type MergeOrderEntry = number | { certificate: string };

// ---------------------------------------------------------------------
// History
// ---------------------------------------------------------------------

export interface ToolRun {
  id: string;
  tool: ToolKind;
  status: "done" | "failed";
  error: string | null;
  settings: Record<string, unknown>;
  inputs: Record<string, unknown>[];
  summary: Record<string, unknown>;
  output: { name: string; size: number } | null;
  expired: boolean;
  expiresAt: string;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  jobId: string | null;
}

export interface ToolRunPage {
  items: ToolRun[];
  total: number;
  page: number;
  pageSize: number;
  users: { id: string; name: string }[];
}

export type ToolRunFilters = Partial<Record<"tool" | "user" | "from" | "to", string>> & { page?: number; pageSize?: number };

export function listToolRuns(filters: ToolRunFilters): Promise<ToolRunPage> {
  return json(`/api/tool-runs${query(filters)}`);
}

export function getToolRun(id: string): Promise<ToolRun> {
  return json(`/api/tool-runs/${id}`);
}

export function toolRunDownload(id: string): Promise<Download> {
  return json(`/api/tool-runs/${id}/download`);
}

/** Where "Repetir" opens the tool, configured from the run. */
export function repeatHref(run: ToolRun): string | null {
  if (run.tool === "bulk_download") {
    const course = run.settings.course as string | undefined;
    const edition = run.settings.edition as string | undefined;
    return course ? `/cursos/${course}${edition ? `#edicao-${edition}` : ""}` : null;
  }
  const section = run.tool === "split" ? "separate" : run.tool;
  return `/ferramentas?secao=${section}&repetir=${run.id}`;
}

// ---------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------

export interface ToolPreset<C = unknown> {
  id: string;
  tool: ToolKind;
  name: string;
  config: C;
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export function listPresets<C = unknown>(tool: ToolKind): Promise<ToolPreset<C>[]> {
  return json(`/api/tool-presets?tool=${tool}`);
}

export function createPreset(tool: ToolKind, name: string, config: SplitConfig | Record<string, unknown>): Promise<ToolPreset> {
  return json("/api/tool-presets", jsonBody("POST", { tool, name, config }));
}

export function updatePreset(id: string, patch: { name?: string; config?: unknown }): Promise<ToolPreset> {
  return json(`/api/tool-presets/${id}`, jsonBody("PATCH", patch));
}

export function deletePreset(id: string): Promise<{ id: string }> {
  return json(`/api/tool-presets/${id}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------
// Name recognition (database) for the split preview
// ---------------------------------------------------------------------

export interface PageRecognition {
  name: string;
  course: string;
  source: "database" | "template";
}

export function recognizePages(texts: string[]): Promise<{ pages: (PageRecognition | null)[]; notes: string[] }> {
  return json("/api/tools/recognize", jsonBody("POST", { texts }));
}

// ---------------------------------------------------------------------
// List exports (CSV / Excel)
// ---------------------------------------------------------------------

export type ExportKind = "certificates" | "students" | "courses" | "editions";
export type ExportFormat = "csv" | "xlsx";

/** Downloads the export through the browser (the API answers the file itself). */
export async function downloadExport(
  kind: ExportKind,
  format: ExportFormat,
  filters: Record<string, string | number | undefined | null> = {}
): Promise<void> {
  const rest = { ...filters };
  delete rest.page;
  delete rest.pageSize;
  const res = await request(`/api/exports/${kind}${query({ ...rest, format })}`);
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${kind}.${format}`;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
