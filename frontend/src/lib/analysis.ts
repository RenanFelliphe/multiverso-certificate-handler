// Analysis API (M11 — backend/src/dashboards/routes.ts): course and
// student dashboards, the start screen's pending items and the edition
// report (PDF).

import { json, request } from "./api";
import { query } from "./certificates";

// ---------------------------------------------------------------------
// Filters (docs/cursos-alunos-dashboards/design.md §7)
// ---------------------------------------------------------------------

export const FILTER_KEYS = ["from", "to", "course", "edition", "source", "program", "area", "level", "modality"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type DashboardFilters = Partial<Record<FilterKey, string>>;

/** The current year, the default period of the dashboards. */
export function defaultPeriod(today = new Date()): { from: string; to: string } {
  const year = today.getFullYear();
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/** Filters → query string. from/to always go (empty = open end). */
function filterQuery(filters: DashboardFilters): string {
  const q = query(filters);
  const extra: string[] = [];
  if (!filters.from) extra.push("from=");
  if (!filters.to) extra.push("to=");
  if (extra.length === 0) return q;
  return q ? `${q}&${extra.join("&")}` : `?${extra.join("&")}`;
}

// ---------------------------------------------------------------------
// Dashboards
// ---------------------------------------------------------------------

export interface Bucket {
  key: string | null;
  label: string | null;
  count: number;
  students?: number;
}

export interface CoursesDashboard {
  goalYear: number;
  totals: {
    certificates: number;
    students: number;
    byStatus: { pending: number; inSigning: number; signed: number; canceled: number };
    signedHours: number;
    daysToSign: number | null;
    courses: number;
    editions: number;
  };
  completionRate: { rate: number | null; concluintes: number; enrolled: number; editions: number };
  byMonth: { month: string; concluintes: number; signed: number }[];
  byCourse: {
    id: string;
    name: string;
    concluintes: number;
    signed: number;
    students: number;
    signedHours: number;
    annualGoal: number | null;
    goalDone: number;
  }[];
  byEdition: {
    id: string;
    name: string;
    courseId: string;
    courseName: string;
    startsOn: string;
    endsOn: string;
    concluintes: number;
    signed: number;
    goal: number | null;
    enrolled: number | null;
    completionRate: number | null;
  }[];
  distribution: Record<"source" | "program" | "area" | "level" | "modality" | "city", Bucket[]>;
}

export interface StudentsDashboard {
  totals: { students: number; newStudents: number; multiCourse: number; withPending: number };
  newByMonth: { month: string; students: number }[];
  topHours: { id: string; name: string; hours: number; certificates: number }[];
  topCourses: { id: string; name: string; certificates: number; students: number }[];
  state: Bucket[];
  city: Bucket[];
  ageBand: Bucket[];
  gender: Bucket[];
  education: Bucket[];
}

export function getCoursesDashboard(filters: DashboardFilters, signal?: AbortSignal): Promise<CoursesDashboard> {
  return json(`/api/dashboards/courses${filterQuery(filters)}`, { signal });
}

export function getStudentsDashboard(filters: DashboardFilters, signal?: AbortSignal): Promise<StudentsDashboard> {
  return json(`/api/dashboards/students${filterQuery(filters)}`, { signal });
}

export const AGE_BANDS: Record<string, string> = {
  ate_17: "Até 17",
  "18_24": "18–24",
  "25_34": "25–34",
  "35_44": "35–44",
  "45_59": "45–59",
  "60_mais": "60 ou mais",
};

// ---------------------------------------------------------------------
// Start screen (design §8)
// ---------------------------------------------------------------------

export interface HomeView {
  staleBatchDays: number;
  staleBatches: { total: number; items: { id: string; number: number; certificates: number; createdAt: string; days: number }[] };
  awaitingBatches: number;
  pending: {
    total: number;
    editions: number;
    items: { courseId: string; courseName: string; editionId: string; editionName: string; count: number; oldest: string }[];
  };
  imports: {
    total: number;
    items: {
      id: string;
      fileName: string;
      createdAt: string;
      importedBy: string | null;
      totalRows: number;
      accepted: number;
      notReceived: number;
      manual: number;
    }[];
  };
  editionsToClose: {
    total: number;
    items: { id: string; name: string; courseId: string; courseName: string; endsOn: string; pending: number }[];
  };
}

export function getHome(): Promise<HomeView> {
  return json("/api/home");
}

// ---------------------------------------------------------------------
// Edition report (design §9.8)
// ---------------------------------------------------------------------

export async function downloadEditionReport(editionId: string): Promise<void> {
  const res = await request(`/api/editions/${editionId}/report`);
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "relatorio-edicao.pdf";
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------
// CSV of a chart (design §7: "cada gráfico permite exportar os dados")
// ---------------------------------------------------------------------

type Cell = string | number | null | undefined;

function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = typeof value === "number" ? String(value).replace(".", ",") : value;
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Same format as the list exports: `;`, UTF-8 BOM, formulas neutralized. */
export function downloadCsv(fileBase: string, headers: string[], rows: Cell[][]): void {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(";"));
  const blob = new Blob([`﻿${lines.join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileBase}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
