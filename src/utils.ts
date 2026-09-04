// utils.ts
// Generic filesystem helpers shared by every command in the project
// (generate, separate, merge, reset). Kept dependency-free from the
// command modules themselves, so any command can require this without
// pulling in a CLI entrypoint as a side effect.

import fs from 'fs';

/**
 * Sanitizes a string for safe use as a file or folder name: strips
 * characters invalid on Windows/macOS/Linux, collapses whitespace and
 * caps the length to avoid absurdly long names.
 */
export function sanitizeFilename(value: string): string {
  const withoutInvalidChars = String(value)
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (withoutInvalidChars === '') {
    throw new Error('resulted in an empty string after sanitization');
  }

  const MAX_LENGTH = 150;
  return withoutInvalidChars.length > MAX_LENGTH
    ? withoutInvalidChars.slice(0, MAX_LENGTH).trim()
    : withoutInvalidChars;
}

/**
 * Ensures a folder exists, creating it (and parents) if necessary.
 */
export function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}
