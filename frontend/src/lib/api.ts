// Typed client for the certificates API (backend/src/server.ts).
// Every call carries the login token; a 401/403 from the login check is
// handed to the AuthProvider (lib/auth.tsx), which signs out or sends the
// user to the 2FA step.

import type { Detection, SplitConfig } from "@certificados/page-planner";
import { accessToken } from "./supabase";

export interface Student {
  name: string;
  course: string;
  hours: string;
  completionDate: string;
  email?: string;
}

export interface StudentRow extends Student {
  problem: string | null;
}

export interface CsvAnalysis {
  fileName: string;
  students: StudentRow[];
  rowErrors: { line: number; reason: string }[];
}

export interface Download {
  url: string;
  fileName: string;
  size: number;
}

export interface GenerateResponse {
  successes: { name: string; course: string; fileName: string }[];
  failures: { name: string; course: string; reason: string }[];
  download: Download | null;
}

export interface SplitResponse {
  fileName: string;
  totalPages: number;
  output: "zip" | "single";
  files: {
    n: number;
    fileName: string;
    pages: number[];
    label: string;
    kind: "group" | "attached";
    recognized: { name: string; course: string } | null;
  }[];
  detections: Detection[];
  warnings: string[];
  download: Download;
}

export interface MergeResponse {
  count: number;
  pageCount: number;
  download: Download;
}

export interface ApiConfig {
  paragraphTemplate: string;
  maxUploadMb: number;
  jobRetentionDays: number;
}

export interface Me {
  id: string;
  email: string | null;
  name: string;
  role: "owner" | "admin";
  aal: "aal1" | "aal2";
  mfa: { enrolled: boolean; required: boolean; pending: "mfa_required" | "mfa_enroll_required" | null };
}

export type GenerateFormat = "merged" | "zip";

/** An error answered by the API: message for the user + optional code. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    /** The rest of the error answer (e.g. the problems that blocked a signing batch). */
    public details: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

/** Codes of the login check (backend/src/auth.ts) that end or block the session. */
const AUTH_CODES = new Set(["unauthenticated", "session_expired", "inactive", "no_profile", "mfa_required", "mfa_enroll_required"]);

let onAuthFailure: ((error: ApiError) => void) | null = null;

/** Registered by the AuthProvider. */
export function setAuthFailureHandler(handler: ((error: ApiError) => void) | null) {
  onAuthFailure = handler;
}

/** Authenticated fetch; throws ApiError when the answer is not 2xx. */
export async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = await accessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    throw new ApiError("Não foi possível falar com o servidor. Verifique se a API está rodando.", 0, "network");
  }
  if (!res.ok) {
    let message = `Erro ${res.status}`;
    let code: string | undefined;
    let details: Record<string, unknown> = {};
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
      if (typeof body?.code === "string") code = body.code;
      if (body && typeof body === "object") details = body;
    } catch {
      if (res.status === 502 || res.status === 500) {
        message = "A API não respondeu. Verifique se ela está rodando (pnpm dev:api).";
      }
    }
    const error = new ApiError(message.charAt(0).toUpperCase() + message.slice(1), res.status, code, details);
    if ((res.status === 401 || res.status === 403) && code && AUTH_CODES.has(code)) onAuthFailure?.(error);
    throw error;
  }
  return res;
}

export async function json<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await request(url, init);
  return (await res.json()) as T;
}

export function jsonBody(method: string, value: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) };
}

export function getMe(): Promise<Me> {
  return json("/api/me");
}

export function updateMyName(name: string): Promise<Me> {
  return json("/api/me", jsonBody("PATCH", { name }));
}

export function analyzeCsv(file: File): Promise<CsvAnalysis> {
  const body = new FormData();
  body.append("file", file);
  return json("/api/csv/analyze", { method: "POST", body });
}

/** Returns an object URL with the PDF preview (revoke it when done). */
export async function previewCertificate(student: Student): Promise<string> {
  const res = await request("/api/certificates/preview", jsonBody("POST", { student }));
  return URL.createObjectURL(await res.blob());
}

export function getConfig(): Promise<ApiConfig> {
  return json("/api/config");
}

// ---------------------------------------------------------------------
// Chunked jobs (docs/arquitetura/design.md §1) — driven by lib/jobs.ts
// ---------------------------------------------------------------------

export type JobStatus = "pending" | "running" | "assembling" | "done" | "failed" | "canceled";

export interface JobView<R = unknown> {
  id: string;
  kind: string;
  status: JobStatus;
  partsTotal: number;
  partsDone: number;
  nextPart: number | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  result: (R & { expired: boolean }) | null;
}

export function startGenerateJob(
  students: Student[],
  format: GenerateFormat,
  sourceFileName?: string
): Promise<JobView<GenerateResponse>> {
  return json("/api/jobs/generate", jsonBody("POST", { students, format, sourceFileName }));
}

/** Split tool: the PDF plus the configuration the preview was planned with. */
export function startSplitJob(file: File, config: SplitConfig): Promise<JobView<SplitResponse>> {
  const body = new FormData();
  body.append("file", file);
  body.append("config", JSON.stringify(config));
  return json("/api/jobs/split", { method: "POST", body });
}

/**
 * Merge tool: each distinct file is uploaded once; `order` lists, for
 * every item of the result, the index of its file (repeats = duplicates)
 * or `{ certificate: id }` for a certificate of the database.
 */
export function startMergeJob(files: File[], order: (number | { certificate: string })[], fileName: string): Promise<JobView<MergeResponse>> {
  const body = new FormData();
  files.forEach((file) => body.append("files", file));
  body.append("order", JSON.stringify(order));
  body.append("fileName", fileName);
  return json("/api/jobs/merge", { method: "POST", body });
}

export function getJob(id: string): Promise<JobView> {
  return json(`/api/jobs/${id}`);
}

export function runJobPart(id: string, part: number): Promise<JobView> {
  return json(`/api/jobs/${id}/parts/${part}`, { method: "POST" });
}

export function assembleJob(id: string): Promise<JobView> {
  return json(`/api/jobs/${id}/assemble`, { method: "POST" });
}

export function retryJob(id: string): Promise<JobView> {
  return json(`/api/jobs/${id}/retry`, { method: "POST" });
}

export function cancelJob(id: string): Promise<JobView> {
  return json(`/api/jobs/${id}/cancel`, { method: "POST" });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
