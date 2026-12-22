// templates/resources.ts
// What a document needs to be laid out and drawn: font files (measured
// with fontkit, embedded by pdf-lib) and assets (images and PDF
// backgrounds). Two sources:
//
//   - localResources(): the default certificate from files in the
//     repository (backend/design/) — the standalone "Emitir certificados"
//     tool, which runs without the database;
//   - dbResources(): fonts and assets registered in the database, files
//     in the `template-assets` bucket (built-in fonts are read from the
//     repository, which has the same files).
//
// File bytes stay cached in memory: the same fonts and backgrounds serve
// every certificate.

import fs from 'fs';
import path from 'path';
import fontkit from '@pdf-lib/fontkit';
import {
  fontKey,
  fontkitMetrics,
  fontsUsed,
  assetsUsed,
  type AssetInfo,
  type FontMetrics,
  type FontProvider,
  type FontRef,
  type FontVariant,
  type TemplateDocument,
} from '@certificados/template-engine';
import type { Db } from '../db';
import type { FileStore } from '../fileStore';

export const DESIGN_DIR = path.join(__dirname, '..', '..', 'design');
export const BUILTIN_FONT_DIR = path.join(DESIGN_DIR, 'fonts');
export const LEGACY_BACKGROUND_FILE = path.join(DESIGN_DIR, 'template', 'template.pdf');

export type AssetKind = 'image' | 'pdf_background';

export interface AssetFile {
  kind: AssetKind;
  mime: string;
  bytes: Uint8Array;
}

export interface TemplateResources {
  fonts: FontProvider;
  /** File of the font the provider measured (same bytes → same widths in the PDF). */
  fontBytes(ref: FontRef): Uint8Array | null;
  assets: Record<string, AssetInfo>;
  assetFile(assetId: string): AssetFile | null;
}

export interface ResourceLoader {
  load(doc: TemplateDocument): Promise<TemplateResources>;
}

interface LoadedFont {
  bytes: Uint8Array;
  metrics: FontMetrics;
}

function loadFont(bytes: Uint8Array): LoadedFont {
  const font = fontkit.create(Buffer.from(bytes)) as unknown as Parameters<typeof fontkitMetrics>[0];
  return { bytes, metrics: fontkitMetrics(font) };
}

function build(fonts: Map<string, LoadedFont>, assets: Map<string, { info: AssetInfo; file: AssetFile }>): TemplateResources {
  return {
    fonts: { get: (ref) => fonts.get(fontKey(ref))?.metrics ?? null },
    fontBytes: (ref) => fonts.get(fontKey(ref))?.bytes ?? null,
    assets: Object.fromEntries([...assets].map(([id, a]) => [id, a.info])),
    assetFile: (id) => assets.get(id)?.file ?? null,
  };
}

// ---------------------------------------------------------------------
// Local (repository files)
// ---------------------------------------------------------------------

/** Asset id of the legacy background in the in-code default document. */
export const LOCAL_BACKGROUND_ID = 'default-background';

const LOCAL_FONTS: Record<string, Partial<Record<FontVariant, string>>> = {
  Montserrat: { regular: 'Montserrat-Regular.ttf', bold: 'Montserrat-Bold.ttf' },
};

const fileCache = new Map<string, Uint8Array>();
function readCached(file: string): Uint8Array {
  let bytes = fileCache.get(file);
  if (!bytes) {
    bytes = new Uint8Array(fs.readFileSync(file));
    fileCache.set(file, bytes);
  }
  return bytes;
}

const fontCache = new Map<string, LoadedFont>();
function cachedFont(cacheKey: string, read: () => Uint8Array | Promise<Uint8Array>): Promise<LoadedFont> | LoadedFont {
  const hit = fontCache.get(cacheKey);
  if (hit) return hit;
  const bytes = read();
  const finish = (b: Uint8Array) => {
    const loaded = loadFont(b);
    fontCache.set(cacheKey, loaded);
    return loaded;
  };
  return bytes instanceof Promise ? bytes.then(finish) : finish(bytes);
}

/** Size of the first page of a PDF, in points (mediabox). */
export async function pdfPageSize(bytes: Uint8Array): Promise<AssetInfo> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (doc.getPageCount() === 0) throw new Error('o PDF não tem páginas');
  const { width, height } = doc.getPage(0).getMediaBox();
  return { width, height };
}

let localBackground: Promise<{ info: AssetInfo; file: AssetFile }> | null = null;

/** Fonts and background of the default certificate, from the repository. */
export function localResources(): ResourceLoader {
  return {
    async load(doc) {
      const fonts = new Map<string, LoadedFont>();
      for (const ref of fontsUsed(doc)) {
        const file = LOCAL_FONTS[ref.family]?.[ref.variant];
        if (!file) continue;
        const full = path.join(BUILTIN_FONT_DIR, file);
        fonts.set(fontKey(ref), await cachedFont(`local:${full}`, () => readCached(full)));
      }
      const assets = new Map<string, { info: AssetInfo; file: AssetFile }>();
      if (assetsUsed(doc).includes(LOCAL_BACKGROUND_ID)) {
        localBackground ??= (async () => {
          const bytes = readCached(LEGACY_BACKGROUND_FILE);
          return { info: await pdfPageSize(bytes), file: { kind: 'pdf_background' as const, mime: 'application/pdf', bytes } };
        })();
        assets.set(LOCAL_BACKGROUND_ID, await localBackground);
      }
      return build(fonts, assets);
    },
  };
}

// ---------------------------------------------------------------------
// Database + Storage
// ---------------------------------------------------------------------

interface FontRow {
  family: string;
  source: 'builtin' | 'uploaded';
  regular_path: string;
  bold_path: string | null;
  italic_path: string | null;
  bold_italic_path: string | null;
}

interface AssetRow {
  id: string;
  kind: AssetKind;
  mime: string;
  storage_path: string;
  width_px: number;
  height_px: number;
}

export const VARIANT_COLUMNS: Record<FontVariant, keyof FontRow> = {
  regular: 'regular_path',
  bold: 'bold_path',
  italic: 'italic_path',
  boldItalic: 'bold_italic_path',
};

const assetCache = new Map<string, Uint8Array>();
const MAX_CACHED_ASSETS = 50;

/** Bytes of a font file: built-in ones from the repository copy, the others from the bucket. */
export function readFontFile(store: FileStore, source: 'builtin' | 'uploaded', storagePath: string): Uint8Array | Promise<Uint8Array> {
  if (source === 'builtin') {
    const local = path.join(BUILTIN_FONT_DIR, path.basename(storagePath));
    if (fs.existsSync(local)) return readCached(local);
  }
  return store.get(storagePath);
}

/**
 * Resources from the database. Inactive fonts still load (a template that
 * already uses one keeps printing); the editor just stops offering them.
 */
export function dbResources(db: Db, store: FileStore): ResourceLoader {
  const readFont = (row: FontRow, storagePath: string) => readFontFile(store, row.source, storagePath);

  return {
    async load(doc) {
      const refs = fontsUsed(doc);
      const families = [...new Set(refs.map((r) => r.family.toLowerCase()))];
      const rows = families.length
        ? await db.query<FontRow>(
            `select family, source, regular_path, bold_path, italic_path, bold_italic_path
               from public.fonts where lower(family) = any($1::text[])`,
            [families]
          )
        : [];
      const byFamily = new Map(rows.map((r) => [r.family.toLowerCase(), r]));
      const fonts = new Map<string, LoadedFont>();
      for (const ref of refs) {
        const row = byFamily.get(ref.family.toLowerCase());
        const storagePath = row?.[VARIANT_COLUMNS[ref.variant]] as string | null | undefined;
        if (!row || !storagePath) continue;
        fonts.set(fontKey(ref), await cachedFont(`db:${storagePath}`, () => readFont(row, storagePath)));
      }

      const ids = assetsUsed(doc).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
      const assetRows = ids.length
        ? await db.query<AssetRow>(
            `select id, kind, mime, storage_path, width_px::float8 as width_px, height_px::float8 as height_px
               from public.template_assets where id = any($1::uuid[])`,
            [ids]
          )
        : [];
      const assets = new Map<string, { info: AssetInfo; file: AssetFile }>();
      for (const row of assetRows) {
        let bytes = assetCache.get(row.storage_path);
        if (!bytes) {
          bytes = await store.get(row.storage_path);
          if (assetCache.size >= MAX_CACHED_ASSETS) assetCache.delete(assetCache.keys().next().value as string);
          assetCache.set(row.storage_path, bytes);
        }
        assets.set(row.id, { info: { width: row.width_px, height: row.height_px }, file: { kind: row.kind, mime: row.mime, bytes } });
      }
      return build(fonts, assets);
    },
  };
}
