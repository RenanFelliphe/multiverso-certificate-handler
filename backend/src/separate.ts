// separate.ts
// Command `separate` (plain mode) / `separate --signed` (signed mode).
//
// Splits a merged certificates PDF (one page per certificate) into one
// file per student, reusing name+course reading/extraction (Step 1,
// certificateReader.ts) and file-name resolution + generic page writing
// (Step 2, certificateWriter.ts).
//
// Plain mode (default): each output file contains only the certificate
// page.
//
// Signed mode (--signed): each output file also receives the Certisign
// block at the end of the source PDF (signature protocol + QR Code),
// which applies to the whole document and doesn't change from student to
// student. The block's size varies with the number of signatures: it
// goes from the first page containing "PROTOCOLO DE ASSINATURA" to the
// last page (detectCertisignTail, in @certificados/page-planner).
//
// These two modes used to be separate scripts (`separate.js` and
// `separateAssinado.js`) that were ~90% identical; they're unified here
// behind a single flag since the only real difference is whether the
// trailing Certisign block gets attached to each output file.
//
// Usage:
//   node dist/separate.js --input=<path.pdf> [--output=<folder>] [--signed]
//   npm run separate -- --input=<path.pdf> [--output=<folder>] [--signed]

import fs from 'fs';
import path from 'path';
import config from './config';
import { detectCertisignTail } from '@certificados/page-planner';
import { entriesFromTexts, readPageTexts } from './certificateReader';
import { resolveFileNames, savePages } from './certificateWriter';
import { prepareDecryptedInput } from './pdfDecrypt';
import { parseArgs, FlagSpec } from './cliArgs';
import type { CertificateEntry } from './types';

const DEFAULT_OUTPUT_DIR = {
  plain: path.join(config.paths.outputDir, 'separate'),
  signed: path.join(config.paths.outputDir, 'separate-signed'),
};

const CLI_SPEC: FlagSpec[] = [
  { name: 'input', type: 'value' },
  { name: 'output', type: 'value' },
  { name: 'signed', type: 'boolean' },
];

/**
 * Accepts a path like "/output/some/file.pdf" (as copy-pasted from a
 * previous command's printed output) and, if a matching file exists
 * under the project's own output folder, resolves it there. Falls back
 * to the path as given otherwise.
 */
function resolveInputPath(inputPath: string): string {
  const givenPath = String(inputPath);
  const pathRelativeToOutput = givenPath.match(/^[/\\]output[/\\](.+)$/i);

  if (pathRelativeToOutput) {
    const projectPath = path.join(config.paths.outputDir, pathRelativeToOutput[1]);
    if (fs.existsSync(projectPath)) {
      return projectPath;
    }
  }

  return givenPath;
}

interface RawArgs {
  input: string | boolean | undefined;
  output: string | boolean | undefined;
  signed: string | boolean | undefined;
}

/**
 * Reads --input, --output and --signed via the shared cliArgs parser
 * (accepts `--flag=value`, `--flag value` and the `npm_config_*`
 * environment variables npm sets).
 */
function readRawArgs(): RawArgs {
  const args = parseArgs(process.argv.slice(2), CLI_SPEC);
  return { input: args.input, output: args.output, signed: args.signed };
}

interface ValidatedArgs {
  inputPath: string;
  outputDir: string;
  signed: boolean;
}

/**
 * Validates the raw arguments and resolves the output path (using the
 * mode-appropriate default folder when `--output` wasn't passed).
 */
function validateArgs({ input, output, signed }: RawArgs): ValidatedArgs {
  if (!input) {
    throw new Error(
      '--input=<path.pdf> is required. E.g.: node dist/separate.js --input=CertificatesMultiverso-Manifesto.pdf'
    );
  }

  const inputPath = resolveInputPath(String(input));
  if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isFile()) {
    throw new Error(`input PDF file not found: ${inputPath}`);
  }

  const signedFlag = Boolean(signed);
  const outputDir = output ? String(output) : signedFlag ? DEFAULT_OUTPUT_DIR.signed : DEFAULT_OUTPUT_DIR.plain;

  // Step 5: if a file (not a folder) already exists at that path, the
  // fs.mkdirSync/fs.writeFileSync error further down (inside the loop,
  // once per certificate) would be cryptic and repeated for every page.
  // Fail early, with a single clear message.
  if (fs.existsSync(outputDir) && !fs.statSync(outputDir).isDirectory()) {
    throw new Error(`--output points to a file that already exists, not a folder: ${outputDir}`);
  }

  return { inputPath, outputDir, signed: signedFlag };
}

interface SeparateResult {
  successes: { page: number; path: string }[];
  failures: { page: number; reason: string }[];
}

/**
 * Runs the full `separate` pipeline: reads the merged PDF, resolves file
 * names (numbering duplicates) and writes one PDF per certificate — one
 * page in plain mode, or [certificate, protocol, QR Code] in signed
 * mode. Pages with `extractionFailed: true` (Step 1) are skipped and
 * land in the summary as a failure, instead of producing a file with an
 * invalid name. A single failure doesn't stop the rest of the pages from
 * being processed (same spirit as `processStudent`/summary in
 * `generate.ts`). Returns the summary (useful for scripts and
 * automation).
 */
export async function run(): Promise<SeparateResult> {
  const { inputPath, outputDir, signed } = validateArgs(readRawArgs());
  fs.mkdirSync(outputDir, { recursive: true });

  // QA finding (Step 7): the input PDF may come encrypted (AES — common
  // in files signed by Certisign). readCertificates/savePages open this
  // kind of file without erroring (`ignoreEncryption`), but the page
  // content stays ciphered in the generated PDFs, which any reader shows
  // as blank. We normalize the input once, here — see src/pdfDecrypt.ts
  // for details.
  console.log('Preparing input PDF (removing encryption, if any)...');
  const { path: decryptedPath, cleanup } = await prepareDecryptedInput(inputPath);

  try {
    console.log(`Reading certificates from: ${inputPath}`);
    const texts = await readPageTexts(fs.readFileSync(decryptedPath), inputPath);
    const certificates = entriesFromTexts(texts);
    const totalPages = certificates.length;
    console.log(`Pages found: ${totalPages}`);

    let certificatePages: CertificateEntry[] = certificates;
    const trailing: number[] = [];

    if (signed) {
      const tail = detectCertisignTail(texts);
      if (!tail) {
        throw new Error(
          'Certisign block not found: no page contains "PROTOCOLO DE ASSINATURA". ' +
            'If the PDF was not signed yet, run separate without --signed.'
        );
      }
      if (tail.from < 2) {
        throw new Error('the PDF has no certificate pages before the Certisign block.');
      }
      for (let page = tail.from; page <= tail.to; page += 1) trailing.push(page - 1);

      // Only the certificate pages (everything before the block) go into
      // name resolution — the protocol/QR Code pages aren't certificates
      // and shouldn't compete for a file name or count as a failure.
      certificatePages = certificates.filter((cert) => cert.index < tail.from - 1);

      console.log(
        `Certisign block attached to every file: pages ${tail.from}-${tail.to} (${trailing.length} pages)`
      );
    }

    const resolved = resolveFileNames(certificatePages);

    console.log(`Writing separated certificates to: ${outputDir}\n`);

    const successes: { page: number; path: string }[] = [];
    const failures: { page: number; reason: string }[] = [];

    for (const cert of resolved) {
      const label = `page ${cert.index + 1}`;

      if (cert.extractionFailed || !cert.outputPath) {
        failures.push({ page: cert.index + 1, reason: 'name/course not recognized in the page text' });
        console.log(`❌ ${label}: name/course not recognized in the page text`);
        continue;
      }

      const outputPath = path.join(outputDir, cert.outputPath);
      const pageIndices = [cert.index, ...trailing];
      try {
        await savePages(decryptedPath, pageIndices, outputPath);
        successes.push({ page: cert.index + 1, path: outputPath });
        console.log(`✅ ${label} -> ${path.basename(outputPath)}`);
      } catch (err) {
        failures.push({ page: cert.index + 1, reason: (err as Error).message });
        console.log(`❌ ${label}: ${(err as Error).message}`);
      }
    }

    console.log('\n===== Summary =====');
    console.log(`Total certificate pages processed      : ${resolved.length}`);
    console.log(`Certificates generated successfully${signed ? ` (${1 + trailing.length} pages each)` : ''}    : ${successes.length}`);
    console.log(`Failures                               : ${failures.length}`);

    if (failures.length > 0) {
      console.log('\nReasons for failures:');
      failures.forEach((f) => console.log(`  page ${f.page}: ${f.reason}`));
    }

    return { successes, failures };
  } finally {
    cleanup();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal error:', (err as Error).message);
    process.exit(1);
  });
}

export { readRawArgs, validateArgs };
