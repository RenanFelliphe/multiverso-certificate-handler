// Persisted import API (backend/src/imports/): analyze a spreadsheet with
// the choices made on the screen, then confirm. Both calls send the file
// again with the options (the server re-reads it to confirm).

import { json } from "./api";

// ---------------------------------------------------------------------
// Selection rule (backend/src/imports/rules.ts)
// ---------------------------------------------------------------------

export type NumberOp = "gt" | "gte" | "lt" | "lte" | "eq" | "ne" | "between";
export type OptionOp = "in" | "not_in" | "contains";
export type FilledOp = "filled" | "empty";
export type DateOp = "before" | "after" | "between" | "on";

export type ValueRef =
  | { kind: "value"; value: number | string }
  | { kind: "column"; column: string }
  | { kind: "edition"; which: "start" | "end" };

export type NumberTest = { type: "number"; op: NumberOp; value: ValueRef; value2?: ValueRef };
export type CellTest =
  | NumberTest
  | { type: "option"; op: OptionOp; values: string[] }
  | { type: "filled"; op: FilledOp }
  | { type: "date"; op: DateOp; value: ValueRef; value2?: ValueRef };

export type Condition =
  | { kind: "column"; column: string; test: CellTest }
  | { kind: "avg" | "sum"; columns: string[]; test: NumberTest }
  | { kind: "atLeast"; columns: string[]; amount: number; unit: "count" | "percent"; test: CellTest };

export interface SelectionRule {
  groups: { conditions: Condition[] }[];
}

export const NUMBER_OPS: Record<NumberOp, string> = {
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  eq: "=",
  ne: "≠",
  between: "entre",
};
export const OPTION_OPS: Record<OptionOp, string> = { in: "é um de", not_in: "não é um de", contains: "contém" };
export const FILLED_OPS: Record<FilledOp, string> = { filled: "preenchida", empty: "vazia" };
export const DATE_OPS: Record<DateOp, string> = { before: "antes de", after: "depois de", between: "entre", on: "no dia" };

/** The rule with every column reference passed through `rename` (relinking). */
export function renameRuleColumns(rule: SelectionRule, rename: (column: string) => string): SelectionRule {
  const ref = (r: ValueRef | undefined) => (r && r.kind === "column" ? { kind: "column" as const, column: rename(r.column) } : r);
  const test = <T extends CellTest>(t: T): T =>
    t.type === "number" || t.type === "date" ? ({ ...t, value: ref(t.value)!, ...(t.value2 ? { value2: ref(t.value2) } : {}) } as T) : t;
  return {
    groups: rule.groups.map((g) => ({
      conditions: g.conditions.map((c) =>
        c.kind === "column"
          ? { ...c, column: rename(c.column), test: test(c.test) }
          : ({ ...c, columns: c.columns.map(rename), test: test(c.test) } as Condition)
      ),
    })),
  };
}

// ---------------------------------------------------------------------
// Options and analysis (backend/src/imports/analyze.ts)
// ---------------------------------------------------------------------

export type Field =
  | "name"
  | "email"
  | "course"
  | "hours"
  | "completionDate"
  | "city"
  | "state"
  | "phone"
  | "birthDate"
  | "gender"
  | "educationLevel";

export type DuplicatePolicy = "keep_last" | "keep_first" | "review";
export type DateOrder = "dmy" | "mdy";

export interface ImportOptions {
  sheet?: string | null;
  headerRow?: number | null;
  dateOrder?: DateOrder | null;
  mapping?: Partial<Record<Field, string | null>>;
  courseId?: string | null;
  editions?: Record<string, string>;
  /** Absent = the rule saved in the course. */
  rule?: SelectionRule | null;
  ignoredRows?: number[];
  overrides?: Record<number, "receive" | "reject">;
  duplicates?: DuplicatePolicy;
  students?: Record<number, string>;
  hours?: Record<number, "default" | "file">;
  saveRule?: boolean;
}

export type ColumnType = "number" | "date" | "option" | "text" | "empty";

export interface ColumnInfo {
  index: number;
  name: string;
  type: ColumnType;
  field: Field | null;
  dateOrder: DateOrder | null;
  values: { value: string; count: number }[];
}

export interface EditionOption {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: "open" | "closed";
}

export interface CourseInFile {
  key: string;
  label: string;
  rows: number;
  course: { id: string; name: string; defaultHours: number; active: boolean } | null;
  suggestion: { id: string; name: string } | null;
  editions: EditionOption[];
  edition: EditionOption | null;
  problem: string | null;
  /** Template the chosen edition prints with (version null = never published). */
  template: { id: string; name: string; version: number | null } | null;
  /** Spreadsheet columns the template's variables read. */
  requiredColumns: { variable: string; column: string; optional: boolean; present: boolean }[];
}

export interface Candidate {
  id: string;
  name: string;
  email: string | null;
  city: string | null;
  state: string | null;
  homonymSeq: number;
  courses: string[];
}

export type StudentResolution =
  | { kind: "new"; homonymOf: number }
  | { kind: "existing"; id: string; name: string; via: "name" | "alias" | "choice" }
  | { kind: "choose"; candidates: Candidate[]; why: string };

export type RowStatus = "receive" | "reject" | "review" | "ignored";

export interface AnalyzedRow {
  line: number;
  cells: string[];
  read: (string | null)[];
  status: RowStatus;
  reason: string | null;
  decidedBy: "rule" | "manual" | "check" | null;
  ruleOutcome: "receive" | "reject" | "review" | null;
  manual: "receive" | "reject" | null;
  data: {
    name: string;
    nameKey: string;
    email: string | null;
    courseId: string | null;
    courseName: string | null;
    editionId: string | null;
    editionName: string | null;
    defaultHours: number | null;
    fileHours: number | null;
    hoursOverride: number | null;
    completionDate: string | null;
    completionDateFrom: "file" | "edition" | null;
    attributes: Partial<Record<string, string>>;
  };
  student: StudentResolution | null;
  /** Students with the same name when it needs (or needed) a choice. */
  homonyms: Candidate[];
  redo: string | null;
  pending: ("student" | "hours")[];
  warnings: string[];
}

export interface ImportAnalysis {
  fileName: string;
  format: "csv" | "xlsx";
  sheets: string[];
  sheet: string | null;
  headerRow: number;
  headerRowDetected: number;
  emptyRowsSkipped: number;
  emptyMarkers: string[];
  columns: ColumnInfo[];
  mapping: Record<Field, string | null>;
  fieldLabels: Record<Field, string>;
  ambiguousDateColumns: string[];
  dateOrder: DateOrder | null;
  courseColumn: boolean;
  courses: CourseInFile[];
  rule: SelectionRule | null;
  ruleSource: "request" | "saved" | "none";
  ruleSavedIn: { courseId: string; courseName: string; updatedAt: string } | null;
  ruleText: string;
  ruleMissingColumns: string[];
  duplicates: DuplicatePolicy;
  rows: AnalyzedRow[];
  counts: { total: number; receive: number; reject: number; review: number; ignored: number; pending: number };
  canImport: boolean;
  blockers: string[];
  warnings: string[];
}

export interface ImportResult {
  importId: string;
  created: number;
  skipped: { line: number; name: string; reason: string }[];
  newStudents: number;
  notReceived: number;
  editions: { courseId: string; courseName: string; editionId: string; editionName: string; created: number }[];
  ruleSaved: boolean;
}

function form(file: File, options: ImportOptions): FormData {
  const body = new FormData();
  body.append("file", file);
  body.append("options", JSON.stringify(options));
  return body;
}

export function analyzeImport(file: File, options: ImportOptions, signal?: AbortSignal): Promise<ImportAnalysis> {
  return json("/api/imports/analyze", { method: "POST", body: form(file, options), signal });
}

export function commitImport(file: File, options: ImportOptions): Promise<ImportResult> {
  return json("/api/imports", { method: "POST", body: form(file, options) });
}
