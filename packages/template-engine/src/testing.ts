// testing.ts
// Helpers for the tests (not exported by the package index): a fake
// monospaced font with exact, easy widths, and draw-list snapshots.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { FontMetrics, FontProvider } from './fonts';
import { fontKey } from './fonts';

/** Every character is `advance` units wide (1000 per em); ascent 800, descent -200. */
export function monoFont(advance: number): FontMetrics {
  return {
    unitsPerEm: 1000,
    ascent: 800,
    descent: -200,
    underlinePosition: -100,
    underlineThickness: 50,
    advance: (text) => Array.from(text).length * advance,
  };
}

/** "Mono": regular 500 units (0.5 em) and bold 600; no italic. */
export function monoProvider(): FontProvider {
  const fonts = new Map([
    [fontKey({ family: 'Mono', variant: 'regular' }), monoFont(500)],
    [fontKey({ family: 'Mono', variant: 'bold' }), monoFont(600)],
  ]);
  return { get: (ref) => fonts.get(fontKey(ref)) ?? null };
}

// Tests run from dist/cjs; snapshots live next to the sources.
const SNAPSHOT_DIR = path.join(__dirname, '..', '..', 'src', '__snapshots__');

/** Compares with the stored snapshot; writes it when missing or with UPDATE_SNAPSHOTS=1. */
export function matchSnapshot(name: string, value: unknown): void {
  const file = path.join(SNAPSHOT_DIR, `${name}.json`);
  const actual = JSON.stringify(value, null, 2) + '\n';
  if (process.env.UPDATE_SNAPSHOTS === '1' || !fs.existsSync(file)) {
    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.equal(actual, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), `snapshot "${name}" mudou (UPDATE_SNAPSHOTS=1 para regravar)`);
}
