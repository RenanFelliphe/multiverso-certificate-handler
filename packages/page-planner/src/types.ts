// Types of the split tool configuration (docs/ferramentas-pdf/design.md §5).
// Everything here is plain JSON: the same object is built by the screen,
// sent to the API and (later) stored as a preset in `tool_presets`.

/** What happens to a page (design §5.2). */
export type PageRole = 'split' | 'exclude' | 'attach';

/** Where an attached page goes in each generated file. */
export type AttachPosition = 'before' | 'after';

/**
 * A page of the source PDF: a 1-based number, or a position counted from
 * the end — `'last'` is the last page, `'last-1'` the one before it — so a
 * preset works on PDFs of any size (design §5.7).
 */
export type PageRef = number | 'last' | `last-${number}`;

/** Detections resolved from the page text before planning (design §5.7). */
export type PageDetector = 'certisign-tail';

export type PageSelector =
  /** Pages `from`..`to` (inclusive); `to` omitted = just `from`. */
  | { kind: 'pages'; from: PageRef; to?: PageRef }
  /** Resolved by `resolveDetections` from the page text. */
  | { kind: 'detected'; detector: PageDetector };

/**
 * Gives a role to a set of pages. Rules apply in order (a later rule wins);
 * pages no rule mentions keep the default role, `split`.
 */
export interface PageRule {
  select: PageSelector;
  role: PageRole;
  /** `attach` only: also generate a file with just this page. Default false. */
  ownFile?: boolean;
  /** `attach` only: before or after the content of each file. Default `after`. */
  position?: AttachPosition;
}

/** How the `split` pages are grouped into files (design §5.3). */
export type SplitMode =
  | { kind: 'single' }
  | { kind: 'everyN'; n: number }
  /** Page numbers of the source PDF, e.g. `"1-2, 3, 4-6"`. */
  | { kind: 'ranges'; ranges: string };

/** ZIP with one PDF per file, or every file concatenated in one PDF (design §5.4). */
export type SplitOutput = 'zip' | 'single';

/** How the generated files are named (design §5.5). */
export type NamingRule =
  /** `Nome do Aluno-Curso.pdf`, read from the page text; falls back to page numbers. */
  | { kind: 'recognize' }
  /** `arquivo-p1.pdf`, `arquivo-p3-4.pdf`. */
  | { kind: 'pages' }
  /** `{n}` = file number, `{paginas}` = its pages. */
  | { kind: 'pattern'; pattern: string };

export interface SplitConfig {
  rules: PageRule[];
  mode: SplitMode;
  output: SplitOutput;
  naming: NamingRule;
}

/** The role of one page after the rules were applied. */
export interface PageAssignment {
  /** 1-based page number. */
  page: number;
  role: PageRole;
  /** Meaningful for `attach` only. */
  ownFile: boolean;
  /** Meaningful for `attach` only. */
  position: AttachPosition;
}

export interface PlannedFile {
  /** 1-based position of the file in the result (`{n}` in name patterns). */
  n: number;
  /** Every page of the file, in order (attached pages included). 1-based. */
  pages: number[];
  /** The pages that make this file what it is (without attached ones). */
  contentPages: number[];
  /** Short description of the pages, e.g. `1+4`, `3-4+21-22`. */
  label: string;
  /** `attached` = the file of an attached page marked "also its own file". */
  kind: 'group' | 'attached';
}

export interface SplitPlan {
  /** False when there are errors; `files` is then empty. */
  ok: boolean;
  totalPages: number;
  roles: PageAssignment[];
  files: PlannedFile[];
  output: SplitOutput;
  /** With output `single`: the pages of the resulting PDF, in order. */
  singlePages: number[];
  errors: string[];
  warnings: string[];
}
