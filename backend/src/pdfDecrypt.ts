// pdfDecrypt.ts
// Step 7 (a QA finding, outside the original plan) — normalizing the
// input PDF before `readCertificates`/`savePages`.
//
// The PDF signed by the Certisign Signature Portal comes back encrypted
// (AES, empty user password — it opens without prompting for a password
// in any reader, but the page content is ciphered). pdf-lib with
// `ignoreEncryption: true` (used in certificateReader.ts and
// certificateWriter.ts) only ignores the encryption header so it can
// open the file — it does NOT decrypt the content streams. The result:
// `savePages` copies still-ciphered bytes into the individual PDFs,
// which any reader (Preview, Acrobat, pdftoppm, etc.) shows as blank /
// with a corrupted-stream error.
//
// The fix happens here, once, at the start of the pipeline: we use the
// `qpdf` binary (a mature, widely used tool built specifically for this
// — rewriting a PDF to remove encryption while keeping the content
// identical) to produce a temporary, already-decrypted copy of the input
// PDF. `separate.ts` (both the plain and signed modes) then uses that
// copy for the rest of the pipeline (both reading text AND writing
// pages), instead of the original file.
//
// `qpdf --decrypt` is safe to run even if the input PDF isn't encrypted
// to begin with (it just becomes a copy) — so this module always
// normalizes the input, without trying to guess beforehand whether it's
// encrypted.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, ExecFileException } from 'child_process';

/**
 * Runs `qpdf --decrypt <input> <output>` and resolves/rejects based on
 * the result. qpdf uses exit code 3 for "success with warnings" (e.g. a
 * PDF with some minor inconsistency, but still processable) — treated
 * here as success, since the output file is generated normally in that
 * case.
 */
function runQpdfDecrypt(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('qpdf', ['--decrypt', inputPath, outputPath], (err: ExecFileException | null, _stdout, stderr) => {
      if (err) {
        if (err.code === 'ENOENT') {
          reject(
            new Error(
              "'qpdf' command not found on the system. Install it to process " +
                'encrypted PDFs (common in files signed by Certisign): ' +
                'Ubuntu/Debian: "apt install qpdf" · macOS: "brew install qpdf" · ' +
                'Windows: https://qpdf.sourceforge.io'
            )
          );
          return;
        }
        // exit code 3 = success with warnings (qpdf still writes the output file).
        if (err.code === 3 && fs.existsSync(outputPath)) {
          resolve();
          return;
        }
        reject(
          new Error(
            `failed to decrypt input PDF with qpdf (${inputPath}): ` + (stderr || err.message).trim()
          )
        );
        return;
      }
      resolve();
    });
  });
}

/**
 * In-memory variant: receives PDF bytes (possibly encrypted) and returns
 * decrypted bytes. qpdf works on files, so this goes through a temporary
 * folder that is always removed.
 */
export async function decryptPdfBytes(bytes: Uint8Array): Promise<Buffer> {
  // Every PDF starts with "%PDF-" (readers tolerate some leading junk, so
  // look at the first KB). Rejecting early avoids qpdf's technical output.
  if (!Buffer.from(bytes.subarray(0, 1024)).toString('latin1').includes('%PDF-')) {
    throw new Error('o arquivo enviado não é um PDF válido');
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certificates-decrypt-'));
  try {
    const inputPath = path.join(tmpDir, 'input.pdf');
    const outputPath = path.join(tmpDir, 'output.pdf');
    fs.writeFileSync(inputPath, bytes);
    try {
      await runQpdfDecrypt(inputPath, outputPath);
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes("'qpdf' command not found")) throw err;
      console.error(message);
      throw new Error('não foi possível ler o PDF: o arquivo parece corrompido ou incompleto');
    }
    return fs.readFileSync(outputPath);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // cleanup must never take down the request
    }
  }
}

export interface DecryptedInput {
  path: string;
  cleanup: () => void;
}

/**
 * Receives the path of the input PDF (possibly encrypted) and returns
 * the path of an already-decrypted temporary copy, ready to be used by
 * `readCertificates`/`savePages`.
 *
 * Returns `{ path, cleanup }` — `path` is the file to use from here on;
 * `cleanup()` removes the temporary file (call it in a `finally`, since
 * the command can fail partway through the batch and the temp file
 * shouldn't be left behind in either case).
 */
export async function prepareDecryptedInput(originalPdfPath: string): Promise<DecryptedInput> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certificates-decrypt-'));
  const decryptedPath = path.join(tmpDir, path.basename(originalPdfPath));

  await runQpdfDecrypt(originalPdfPath, decryptedPath);

  return {
    path: decryptedPath,
    cleanup() {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // cleaning up the temp file should never take down the main command
      }
    },
  };
}
