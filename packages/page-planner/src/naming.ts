// File names for the split result (design §5.5).

import { compactPages } from './pages.js';
import type { NamingRule, PlannedFile, SplitPlan } from './types.js';

/** Strips characters invalid in file names (Windows/macOS/Linux) and caps the length. */
export function sanitizeFileName(value: string, fallback = 'arquivo'): string {
  const clean = String(value ?? '')
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const capped = clean.length > 150 ? clean.slice(0, 150).trim() : clean;
  return capped === '' ? fallback : capped;
}

/** The name of the uploaded file without folders and without `.pdf`. */
export function baseNameOf(fileName: string): string {
  const last = String(fileName ?? '').split(/[/\\]/).pop() ?? '';
  return sanitizeFileName(last.replace(/\.pdf$/i, ''), 'arquivo');
}

/**
 * Numbers repeated names instead of overwriting: when a name appears more
 * than once, every occurrence gets `-1`, `-2`... in order (same rule as
 * the original separator). Case-insensitive; `ext` is kept at the end.
 */
export function dedupeNames(names: string[], ext = '.pdf'): string[] {
  const count = new Map<string, number>();
  for (const name of names) count.set(name.toLowerCase(), (count.get(name.toLowerCase()) ?? 0) + 1);
  const seen = new Map<string, number>();
  const taken = new Set<string>();
  return names.map((name) => {
    const key = name.toLowerCase();
    let candidate = name;
    if ((count.get(key) ?? 0) > 1) {
      let i = (seen.get(key) ?? 0) + 1;
      candidate = `${name}-${i}`;
      while (taken.has(candidate.toLowerCase())) {
        i += 1;
        candidate = `${name}-${i}`;
      }
      seen.set(key, i);
    }
    taken.add(candidate.toLowerCase());
    return `${candidate}${ext}`;
  });
}

export interface Recognized {
  name: string;
  course: string;
}

export interface NamedFile extends PlannedFile {
  fileName: string;
  /** Present when the naming rule is `recognize` and the page was recognized. */
  recognized: Recognized | null;
}

export interface NamingOptions {
  /** Uploaded file name (used for page-number names). */
  sourceFileName: string;
  /** `recognize` only: who the file belongs to, read from its content pages. */
  recognize?: (file: PlannedFile) => Recognized | null;
}

function pagesName(base: string, file: PlannedFile): string {
  return `${base}-p${compactPages(file.contentPages, '_')}`;
}

/**
 * Names every planned file. Never invents a name: an unrecognized file is
 * named after its pages, with a warning.
 */
export function nameFiles(plan: SplitPlan, naming: NamingRule, options: NamingOptions): { files: NamedFile[]; warnings: string[] } {
  const base = baseNameOf(options.sourceFileName);
  const warnings: string[] = [];
  const recognizedList: (Recognized | null)[] = [];

  const raw = plan.files.map((file) => {
    let recognized: Recognized | null = null;
    let name: string;
    if (naming.kind === 'recognize') {
      recognized = file.kind === 'group' && options.recognize ? options.recognize(file) : null;
      if (recognized) {
        name = `${sanitizeFileName(recognized.name)}-${sanitizeFileName(recognized.course)}`;
      } else {
        name = pagesName(base, file);
        if (file.kind === 'group') {
          warnings.push(`arquivo ${file.n} (página ${file.label}): aluno e curso não reconhecidos — nomeado pelo número da página`);
        }
      }
    } else if (naming.kind === 'pattern') {
      const replaced = String(naming.pattern ?? '')
        .replace(/\{n\}/gi, String(file.n))
        .replace(/\{paginas\}/gi, compactPages(file.pages, '_'));
      name = sanitizeFileName(replaced, pagesName(base, file));
    } else {
      name = pagesName(base, file);
    }
    recognizedList.push(recognized);
    return name;
  });

  const unique = dedupeNames(raw);
  return {
    files: plan.files.map((file, i) => ({ ...file, fileName: unique[i], recognized: recognizedList[i] })),
    warnings,
  };
}

/** Name of the result when the output is a single PDF. */
export function singleOutputName(sourceFileName: string): string {
  return `${baseNameOf(sourceFileName)}-editado.pdf`;
}
