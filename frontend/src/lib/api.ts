// Typed client for the certificates API (backend/src/server.ts).

import type { Detection, SplitConfig } from "@certificados/page-planner";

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
  id: string;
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
  downloadTtlMinutes: number;
}

export type GenerateFormat = "merged" | "zip";

async function request(url: string, init: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error("Não foi possível falar com o servidor. Verifique se a API está rodando.");
  }
  if (!res.ok) {
    let message = `Erro ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      if (res.status === 502 || res.status === 500) {
        message = "A API não respondeu. Verifique se ela está rodando (npm run dev no backend).";
      }
    }
    throw new Error(message.charAt(0).toUpperCase() + message.slice(1));
  }
  return res;
}

async function json<T>(url: string, init: RequestInit): Promise<T> {
  const res = await request(url, init);
  return (await res.json()) as T;
}

export function analyzeCsv(file: File): Promise<CsvAnalysis> {
  const body = new FormData();
  body.append("file", file);
  return json("/api/csv/analyze", { method: "POST", body });
}

export function generateCertificates(students: Student[], format: GenerateFormat): Promise<GenerateResponse> {
  return json("/api/certificates/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ students, format }),
  });
}

/** Returns an object URL with the PDF preview (revoke it when done). */
export async function previewCertificate(student: Student): Promise<string> {
  const res = await request("/api/certificates/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student }),
  });
  return URL.createObjectURL(await res.blob());
}

export function getConfig(): Promise<ApiConfig> {
  return json("/api/config", { method: "GET" });
}

/** Split tool: the PDF plus the configuration the preview was planned with. */
export function splitPdf(file: File, config: SplitConfig): Promise<SplitResponse> {
  const body = new FormData();
  body.append("file", file);
  body.append("config", JSON.stringify(config));
  return json("/api/tools/split", { method: "POST", body });
}

/**
 * Merge tool: each distinct file is uploaded once; `order` lists, for
 * every item of the result, the index of its file (repeats = duplicates).
 */
export function mergePdfs(files: File[], order: number[], fileName: string): Promise<MergeResponse> {
  const body = new FormData();
  files.forEach((file) => body.append("files", file));
  body.append("order", JSON.stringify(order));
  body.append("fileName", fileName);
  return json("/api/tools/merge", { method: "POST", body });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
