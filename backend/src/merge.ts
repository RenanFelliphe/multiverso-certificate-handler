// merge.ts
// Merges separated certificate PDFs into a single file, preserving the
// alphabetical order of the paths found.
//
// Usage:
//   node dist/merge.js --input=<folder> [--output=<file.pdf>]
//   npm run merge -- --input=<folder> [--output=<file.pdf>]

import fs from 'fs';
import path from 'path';
import config from './config';
import { mergePdfs } from './certificateWriter';
import { parseArgs, FlagSpec } from './cliArgs';

const DEFAULT_OUTPUT_DIR = path.join(config.paths.outputDir, 'merge');
const DEFAULT_OUTPUT = path.join(DEFAULT_OUTPUT_DIR, 'certificates-merged.pdf');

const CLI_SPEC: FlagSpec[] = [
  { name: 'input', type: 'value' },
  { name: 'output', type: 'value' },
];

interface RawArgs {
  input: string | boolean | undefined;
  output: string | boolean | undefined;
}

function readRawArgs(): RawArgs {
  const args = parseArgs(process.argv.slice(2), CLI_SPEC);
  return { input: args.input, output: args.output };
}

interface ValidatedArgs {
  inputDir: string;
  outputPath: string;
}

function validateArgs({ input, output }: RawArgs): ValidatedArgs {
  if (!input) {
    throw new Error('--input=<folder> is required. E.g.: npm run merge -- --input=output/separate');
  }
  const inputStr = String(input);
  if (!fs.existsSync(inputStr) || !fs.statSync(inputStr).isDirectory()) {
    throw new Error(`--input must point to an existing folder: ${inputStr}`);
  }

  const outputPath = output ? String(output) : DEFAULT_OUTPUT;
  if (fs.existsSync(outputPath) && fs.statSync(outputPath).isDirectory()) {
    throw new Error(`--output must point to a PDF file, not a folder: ${outputPath}`);
  }

  return { inputDir: inputStr, outputPath };
}

function listPdfsRecursively(dir: string): string[] {
  const found: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...listPdfsRecursively(entryPath));
    } else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.pdf') {
      found.push(entryPath);
    }
  }
  return found.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

interface MergeResult {
  path: string;
  count: number;
}

export async function run(): Promise<MergeResult> {
  const { inputDir, outputPath } = validateArgs(readRawArgs());
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const absoluteOutputPath = path.resolve(outputPath);
  const pdfPaths = listPdfsRecursively(inputDir).filter(
    (pdfPath) => path.resolve(pdfPath) !== absoluteOutputPath
  );
  if (pdfPaths.length === 0) {
    throw new Error(`no PDF file found in: ${inputDir}`);
  }

  console.log(`Merging ${pdfPaths.length} PDF(s) from: ${inputDir}`);
  await mergePdfs(pdfPaths, outputPath);
  console.log(`Merged PDF saved to: ${outputPath}`);
  return { path: outputPath, count: pdfPaths.length };
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal error:', (err as Error).message);
    process.exit(1);
  });
}

export { readRawArgs, validateArgs, listPdfsRecursively };
