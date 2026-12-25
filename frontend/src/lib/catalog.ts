// Registration API (backend/src/catalog/routes.ts): managed lists,
// courses, editions and students — plus the Portuguese labels of their
// enumerated values.

import { json, jsonBody } from "./api";

// ---------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------

export const LEVELS = {
  introductory: "Introdutório",
  intermediate: "Intermediário",
  advanced: "Avançado",
} as const;
export type CourseLevel = keyof typeof LEVELS;

export const MODALITIES = {
  in_person: "Presencial",
  live_online: "Online ao vivo",
  self_paced: "EAD (no seu ritmo)",
  hybrid: "Híbrido",
} as const;
export type Modality = keyof typeof MODALITIES;

export const GENDERS = {
  female: "Feminino",
  male: "Masculino",
  non_binary: "Não binário",
  other: "Outro",
  not_informed: "Prefiro não informar",
} as const;
export type Gender = keyof typeof GENDERS;

export const EDUCATION_LEVELS = {
  elementary_incomplete: "Fundamental incompleto",
  elementary: "Fundamental completo",
  high_school_incomplete: "Médio incompleto",
  high_school: "Médio completo (ou técnico)",
  higher_incomplete: "Superior incompleto",
  higher: "Superior completo",
  postgraduate: "Pós-graduação",
} as const;
export type EducationLevel = keyof typeof EDUCATION_LEVELS;

export const CERTIFICATE_STATUS = {
  pending: "Pendente",
  in_signing: "Aguardando assinatura",
  signed: "Assinado",
  canceled: "Cancelado",
} as const;

export const STATES = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

// ---------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------

export const LIST_KINDS = {
  sources: { title: "Origens", singular: "origem", hint: "Provedor do curso: Multiverso, IBM SkillsBuild, Microsoft…" },
  programs: { title: "Programas", singular: "programa", hint: "Programa ou iniciativa: Rio Pomba Valley…" },
  areas: { title: "Áreas temáticas", singular: "área temática", hint: "Inteligência Artificial, Empregabilidade…" },
} as const;
export type ListKind = keyof typeof LIST_KINDS;

export interface ListItem {
  id: string;
  name: string;
  active: boolean;
  courses: number;
}

export type Lists = Record<ListKind, ListItem[]>;

export function getLists(): Promise<Lists> {
  return json("/api/lists");
}

export function createListItem(kind: ListKind, name: string): Promise<ListItem> {
  return json(`/api/lists/${kind}`, jsonBody("POST", { name }));
}

export function updateListItem(kind: ListKind, id: string, patch: { name?: string; active?: boolean }): Promise<ListItem> {
  return json(`/api/lists/${kind}/${id}`, jsonBody("PATCH", patch));
}

// ---------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------

export interface ListRef {
  id: string;
  name: string;
  active: boolean;
}

export interface Course {
  id: string;
  name: string;
  defaultHours: number;
  active: boolean;
  source: ListRef | null;
  program: ListRef | null;
  area: ListRef | null;
  level: CourseLevel | null;
  defaultModality: Modality | null;
  annualGoal: number | null;
  description: string | null;
  link: string | null;
  tags: string[];
  /** Template the course issues with; null = it can't issue yet. */
  template: { id: string; name: string; published: boolean } | null;
  editions: number;
  openEditions: number;
  certificates: number;
  students: number;
  createdAt: string;
  updatedAt: string;
}

export interface CourseInput {
  name: string;
  defaultHours: number | string;
  sourceId: string | null;
  programId: string | null;
  areaId: string | null;
  level: CourseLevel | null;
  defaultModality: Modality | null;
  annualGoal: number | string | null;
  description: string | null;
  link: string | null;
  tags: string[];
  active?: boolean;
}

export type CourseFilters = Partial<Record<"q" | "source" | "program" | "area" | "level" | "modality" | "tag" | "status", string>>;

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export async function listCourses(filters: CourseFilters = {}): Promise<Course[]> {
  return (await json<{ items: Course[] }>(`/api/courses${query(filters)}`)).items;
}

export interface Indicators {
  certificates: number;
  students: number;
  byStatus: { pending: number; inSigning: number; signed: number; canceled: number };
  signedHours: number;
  daysToSign: number | null;
}

export interface CourseIndicators extends Indicators {
  year: number;
  yearCertificates: number;
  annualGoal: number | null;
}

export interface EditionIndicators extends Indicators {
  goal: number | null;
  enrolled: number | null;
  completionRate: number | null;
}

/** The course page answer also carries the indicators (C4). */
export function getCourse(id: string): Promise<Course & { indicators?: CourseIndicators }> {
  return json(`/api/courses/${id}`);
}

export function createCourse(input: CourseInput): Promise<Course> {
  return json("/api/courses", jsonBody("POST", input));
}

export function updateCourse(id: string, patch: Partial<CourseInput>): Promise<Course> {
  return json(`/api/courses/${id}`, jsonBody("PATCH", patch));
}

// ---------------------------------------------------------------------
// Editions
// ---------------------------------------------------------------------

export interface Edition {
  id: string;
  courseId: string;
  courseName: string;
  name: string;
  startsOn: string;
  endsOn: string;
  /** "interval": startsOn–endsOn; "days": the classDays (start and end are the first and last). */
  dateMode: "interval" | "days";
  /** yyyy-mm-dd, sorted; empty for an interval. */
  classDays: string[];
  modality: Modality;
  city: string | null;
  instructors: string | null;
  goal: number | null;
  enrolledCount: number | null;
  status: "open" | "closed";
  certificates: number;
  createdAt: string;
  updatedAt: string;
}

export interface EditionInput {
  name: string;
  startsOn: string;
  endsOn: string;
  dateMode: "interval" | "days";
  classDays: string[];
  modality: Modality | null;
  city: string | null;
  instructors: string | null;
  goal: number | string | null;
  enrolledCount: number | string | null;
}

export async function listEditions(courseId: string): Promise<(Edition & { indicators?: EditionIndicators | null })[]> {
  return (await json<{ items: (Edition & { indicators?: EditionIndicators | null })[] }>(`/api/courses/${courseId}/editions`)).items;
}

export function createEdition(courseId: string, input: EditionInput): Promise<Edition> {
  return json(`/api/courses/${courseId}/editions`, jsonBody("POST", input));
}

export function updateEdition(id: string, patch: Partial<EditionInput>): Promise<Edition> {
  return json(`/api/editions/${id}`, jsonBody("PATCH", patch));
}

export function setEditionStatus(id: string, status: "open" | "closed"): Promise<Edition> {
  return json(`/api/editions/${id}/${status === "closed" ? "close" : "reopen"}`, { method: "POST" });
}

// ---------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------

export interface StudentSummary {
  id: string;
  name: string;
  email: string | null;
  city: string | null;
  state: string | null;
  homonymSeq: number;
  homonyms: number;
  certificates: number;
  courses: number;
  createdAt: string;
}

export interface StudentCertificate {
  id: string;
  courseId: string;
  courseName: string;
  editionId: string;
  editionName: string;
  status: keyof typeof CERTIFICATE_STATUS;
  verificationCode: string;
  completionDate: string;
  hours: number;
}

export interface Student extends StudentSummary {
  phone: string | null;
  birthDate: string | null;
  gender: Gender | null;
  educationLevel: EducationLevel | null;
  aliases: string[];
  certificateList: StudentCertificate[];
  updatedAt: string;
}

export interface StudentInput {
  name: string;
  email: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: Gender | null;
  educationLevel: EducationLevel | null;
}

export interface StudentPage {
  items: StudentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export function listStudents(params: { q?: string; course?: string; edition?: string; page?: number; pageSize?: number }): Promise<StudentPage> {
  return json(`/api/students${query(params)}`);
}

export function getStudent(id: string): Promise<Student> {
  return json(`/api/students/${id}`);
}

export function updateStudent(id: string, patch: Partial<StudentInput>): Promise<{ student: Student; warnings: string[] }> {
  return json(`/api/students/${id}`, jsonBody("PATCH", patch));
}

// ---------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------

/** "2026-11-01" → "01/11/2026" (no time zone shifts). */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** "01/11 – 30/11/2026", or with both years when they differ. */
export function formatPeriod(startsOn: string, endsOn: string): string {
  const [ys, ms, ds] = startsOn.split("-");
  const [ye] = endsOn.split("-");
  return ys === ye ? `${ds}/${ms} – ${formatDate(endsOn)}` : `${formatDate(startsOn)} – ${formatDate(endsOn)}`;
}

export function formatHours(hours: number): string {
  return `${hours.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} h`;
}
