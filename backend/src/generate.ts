// generate.ts
// Step 4 — Orchestration and file naming.
// Step 5 — Error handling and final summary.
// Step 9 — CLI (--count / --all) and output organized by course.
//
// Reads the CSV of approved students, generates one certificate PDF per
// student and saves it to output/{course}/Student Name-Course.pdf. Each
// student is processed independently: a failure doesn't stop the rest
// from being processed. At the end, prints a summary with totals
// processed, successes and failures (with reason).

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import config from './config';
import { readStudents } from './csvReader';
import { generateCertificate } from './legacy/certificateGenerator';
import { sanitizeFilename, ensureDir } from './utils';
import { parseArgs, FlagSpec } from './cliArgs';
import { mergeBytes } from './certificateWriter';
import type { Student, CsvRowError } from './types';

/**
 * Computes a free output path for the student's certificate:
 * output/{course}/{name}-{course}.pdf
 * Organizes PDFs into a subfolder per course (a new folder is created
 * the first time that course appears). If, for some reason, the file
 * already exists (e.g. a duplicate CSV row), appends a numeric suffix
 * instead of overwriting — no certificate is silently lost.
 */
function outputPathForStudent(student: Student, outputDir: string): string {
  const fileName = sanitizeFilename(student.name);
  const courseName = sanitizeFilename(student.course);

  const courseDir = path.join(outputDir, courseName);
  ensureDir(courseDir);

  const base = `${fileName}-${courseName}`;
  let candidate = path.join(courseDir, `${base}.pdf`);
  let counter = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(courseDir, `${base} (${counter}).pdf`);
    counter += 1;
  }

  return candidate;
}

/**
 * Generates and saves a single student's certificate. Doesn't catch
 * exceptions — the caller decides how to handle them (allows reuse in
 * scripts without swallowing the error).
 */
export async function processStudent(student: Student, outputDir: string = config.paths.outputDir): Promise<string> {
  const outputPath = outputPathForStudent(student, outputDir);

  const pdfBytes = await generateCertificate(student);
  fs.writeFileSync(outputPath, pdfBytes);

  return outputPath;
}

function mergedOutputPath(outputDir: string): string {
  const base = path.join(outputDir, 'certificates.pdf');
  if (!fs.existsSync(base)) {
    return base;
  }

  let counter = 2;
  let candidate = path.join(outputDir, `certificates (${counter}).pdf`);
  while (fs.existsSync(candidate)) {
    counter += 1;
    candidate = path.join(outputDir, `certificates (${counter}).pdf`);
  }
  return candidate;
}

export function listTables(): string[] {
  if (!fs.existsSync(config.paths.dataDir)) {
    throw new Error(`data folder not found: ${config.paths.dataDir}`);
  }

  return fs
    .readdirSync(config.paths.dataDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.csv')
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export function resolveTablePath(tableName?: string | boolean): string {
  const tables = listTables();
  if (tables.length === 0) {
    throw new Error(`no CSV table found in: ${config.paths.dataDir}`);
  }

  if (!tableName) {
    if (tables.length === 1) {
      return path.join(config.paths.dataDir, tables[0]);
    }
    throw new Error(
      `there is more than one CSV table in ${config.paths.dataDir}. ` +
        `Specify one with --table=<n>. Options: ${tables.join(', ')}`
    );
  }

  const tableNameStr = String(tableName);
  const fileName = path.basename(tableNameStr);
  if (fileName !== tableNameStr || !tables.includes(fileName)) {
    throw new Error(`table not found: "${tableNameStr}". ` + `Available options: ${tables.join(', ')}`);
  }

  return path.join(config.paths.dataDir, fileName);
}

// ---------------------------------------------------------------------
// CLI: argument parsing and count validation
// ---------------------------------------------------------------------

const CLI_SPEC: FlagSpec[] = [
  { name: 'table', type: 'value' },
  { name: 'csv', type: 'value' },
  { name: 'count', type: 'value' },
  { name: 'all', type: 'boolean' },
  { name: 'as-one', type: 'boolean' },
];

interface RawArgs {
  rawCount: string | boolean | undefined;
  all: string | boolean | undefined;
  asOne: string | boolean | undefined;
  table: string | boolean | undefined;
}

/**
 * Reads --table/--csv, --count, --all and --as-one via the shared
 * cliArgs parser and normalizes the --table/--csv alias into a single
 * `table` field.
 */
export function readRawArgs(): RawArgs {
  const args = parseArgs(process.argv.slice(2), CLI_SPEC);
  return {
    rawCount: args.count,
    all: args.all,
    asOne: args['as-one'],
    table: args.table || args.csv,
  };
}

type GenerateIntent =
  | { mode: 'all'; asOne: boolean }
  | { mode: 'count'; count: number; asOne: boolean };

/**
 * Validates and interprets the raw arguments, without yet knowing the
 * total number of students in the CSV (that's validated later, in
 * `resolveCount`).
 */
export function validateArgs({ rawCount, all, asOne = false }: {
  rawCount: string | boolean | undefined;
  all: string | boolean | undefined;
  asOne?: string | boolean | undefined;
}): GenerateIntent {
  if (all && rawCount !== undefined) {
    throw new Error('Cannot use --count and --all at the same time. Choose only one.');
  }

  const asOneFlag = Boolean(asOne);

  if (all) {
    return { mode: 'all', asOne: asOneFlag };
  }

  if (rawCount === undefined) {
    // Shortcut: no count given -> generate only the first certificate.
    console.log(
      'ℹ Count not set. Generating only the first certificate ' +
        '(shortcut for --count 1). Use --count N to choose the amount ' +
        'or --all to generate all of them.'
    );
    return { mode: 'count', count: 1, asOne: asOneFlag };
  }

  const count = Number(rawCount);
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`Invalid count: "${rawCount}". Use an integer greater than zero, e.g. --count 5.`);
  }

  return { mode: 'count', count, asOne: asOneFlag };
}

/**
 * Asks a Y/N question in the terminal and resolves to `true` for
 * answers starting with "s" (sim/yes) and `false` for anything else
 * (including an empty Enter).
 */
function askYesNo(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`${question} (S/N): `, (answer) => {
      rl.close();
      resolve(String(answer).trim().toLowerCase().startsWith('s'));
    });
  });
}

/**
 * Given the requested mode/count and the total number of valid students
 * available, decides how many certificates will actually be generated
 * in this run — asking the user when the request exceeds what's
 * available.
 */
async function resolveCount(intent: GenerateIntent, totalStudents: number): Promise<number> {
  if (totalStudents === 0) {
    throw new Error('There are no valid students in the CSV to generate certificates for.');
  }

  if (intent.mode === 'all') {
    return totalStudents;
  }

  if (intent.count > totalStudents) {
    const confirmed = await askYesNo(
      `There are only ${totalStudents} valid student(s) in the sheet (you asked for ${intent.count}). Generate all ${totalStudents}?`
    );
    if (!confirmed) {
      console.log('Operation canceled by the user. No certificate was generated.');
      return 0;
    }
    return totalStudents;
  }

  return intent.count;
}

interface StudentResult {
  name: string;
  path: string;
}

interface StudentFailure {
  name: string;
  reason: string;
}

export interface GenerateSummary {
  successes: StudentResult[];
  generationFailures: StudentFailure[];
  readErrors: CsvRowError[];
  canceled?: boolean;
}

/**
 * Runs the full pipeline: reads the CSV, generates the requested number
 * of certificates (--count N / --all / default = 1) and prints the
 * final summary. Returns the summary (useful for scripts and
 * automation).
 */
export async function run(): Promise<GenerateSummary> {
  const rawArgs = readRawArgs();
  const intent = validateArgs(rawArgs);
  const tablePath = resolveTablePath(rawArgs.table);

  ensureDir(config.paths.outputDir);

  console.log(`Reading students from: ${tablePath}`);
  const { students: allStudents, errors: readErrors } = await readStudents(tablePath);
  console.log(`Valid students in the CSV: ${allStudents.length}`);
  if (readErrors.length > 0) {
    console.log(`Rows discarded while reading the CSV: ${readErrors.length}`);
  }

  const count = await resolveCount(intent, allStudents.length);
  if (count === 0) {
    return { successes: [], generationFailures: [], readErrors, canceled: true };
  }

  const students = allStudents.slice(0, count);
  console.log(`Generating ${students.length} of ${allStudents.length} available certificate(s).\n`);

  const successes: StudentResult[] = [];
  const generationFailures: StudentFailure[] = [];
  const pdfs: Uint8Array[] = [];
  const outputDir = path.join(config.paths.outputDir, intent.asOne ? 'generate-as-one' : 'generate');
  ensureDir(outputDir);
  const mergedPath = intent.asOne ? mergedOutputPath(outputDir) : null;

  for (const student of students) {
    try {
      let outputPath: string;
      if (intent.asOne) {
        pdfs.push(await generateCertificate(student));
        outputPath = mergedPath as string;
      } else {
        outputPath = await processStudent(student, outputDir);
      }
      successes.push({ name: student.name, path: outputPath });
      console.log(`✅ ${student.name} -> ${intent.asOne ? 'merged PDF' : path.basename(outputPath)}`);
    } catch (err) {
      generationFailures.push({ name: student.name, reason: (err as Error).message });
      console.log(`❌ ${student.name}: ${(err as Error).message}`);
    }
  }

  if (intent.asOne && pdfs.length > 0 && mergedPath) {
    await mergeBytes(pdfs, mergedPath);
    console.log(`Merged PDF saved to: ${mergedPath}`);
  }

  // --- Final summary ---
  console.log('\n===== Summary =====');
  console.log(`CSV rows discarded while reading      : ${readErrors.length}`);
  console.log(`Certificates generated successfully   : ${successes.length}`);
  console.log(`PDF generation failures                : ${generationFailures.length}`);
  console.log(`Selected in this run (--count/--all)  : ${students.length}`);
  console.log(`Total valid students in the CSV       : ${allStudents.length}`);
  console.log(`Total CSV rows (valid+error)           : ${allStudents.length + readErrors.length}`);

  if (readErrors.length > 0) {
    console.log('\nReasons for rows discarded while reading the CSV:');
    readErrors.forEach((e) => console.log(`  line ${e.line}: ${e.reason}`));
  }

  if (generationFailures.length > 0) {
    console.log('\nReasons for PDF generation failures:');
    generationFailures.forEach((f) => console.log(`  ${f.name}: ${f.reason}`));
  }

  return { successes, generationFailures, readErrors };
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal error:', (err as Error).message);
    process.exit(1);
  });
}
