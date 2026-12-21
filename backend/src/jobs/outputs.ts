// jobs/outputs.ts
// Building and joining the files of the parts.

import JSZip from 'jszip';
import { mergeToBytes } from '../certificateWriter';

export const PDF = 'application/pdf';
export const ZIP = 'application/zip';

/** A part's ZIP: no compression (the final ZIP compresses once). */
export async function zipOf(entries: { name: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const entry of entries) zip.file(entry.name, entry.bytes);
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}

/** Joins the parts' ZIPs into the final one, in part order. */
export async function joinZips(parts: Uint8Array[]): Promise<Uint8Array> {
  const output = new JSZip();
  for (const bytes of parts) {
    const part = await JSZip.loadAsync(bytes);
    const names = Object.keys(part.files).filter((name) => !part.files[name].dir);
    for (const name of names) {
      output.file(name, await part.files[name].async('uint8array'));
    }
  }
  return output.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Joins the parts' PDFs (copy of the pages), in part order. */
export function joinPdfs(parts: Uint8Array[]): Promise<Uint8Array> {
  return mergeToBytes(parts);
}

/** The parts' files that exist, in order. */
export async function partFiles(
  partsTotal: number,
  read: (index: number) => Promise<Uint8Array | null>
): Promise<Uint8Array[]> {
  const files: Uint8Array[] = [];
  for (let i = 0; i < partsTotal; i++) {
    const bytes = await read(i);
    if (bytes) files.push(bytes);
  }
  return files;
}

/** Splits `count` items into consecutive slices of `size`. */
export function sliceOf(index: number, size: number, count: number): [number, number] {
  return [index * size, Math.min((index + 1) * size, count)];
}
