// templates/uploads.ts
// Images, PDF backgrounds and fonts sent by admin/owner (design §6.2, §10,
// §12). Files go to the `template-assets` bucket:
//   images/{sha256}.png|jpg      backgrounds/{sha256}.pdf (1st page only)
//   thumbs/{sha256}.webp         small copy of an image, for lists (logo library)
//   fonts/uploaded/{fontId}/{variant}.ttf|otf
// The same file sent twice is the same asset (sha256). WEBP, AVIF and SVG
// are converted to PNG on upload (the PDF only embeds PNG and JPEG); the
// asset keeps the original file name.

import { createHash, randomUUID } from 'crypto';
import fontkit from '@pdf-lib/fontkit';
import sharp from 'sharp';
import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import { FONT_VARIANTS, type FontVariant } from '@certificados/template-engine';
import type { AuthUser } from '../auth';
import { audit, type Actor } from '../audit';
import type { Db } from '../db';
import { UserError } from '../errors';
import type { FileStore } from '../fileStore';
import { tidy } from '../catalog/input';
import type { GoogleFonts } from './googleFonts';
import { readFontFile, VARIANT_COLUMNS } from './resources';

export const MAX_ASSET_BYTES = 15 * 1024 * 1024;
const SIGNED_URL_SECONDS = 3600;

// ---------------------------------------------------------------------
// Images and backgrounds
// ---------------------------------------------------------------------

/** Width × height of a PNG or JPEG from its header; null when it isn't one. */
export function imageSize(bytes: Uint8Array): { mime: 'image/png' | 'image/jpeg'; width: number; height: number } | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('ascii', 12, 16) === 'IHDR') {
    return { mime: 'image/png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const length = b.readUInt16BE(i + 2);
      // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + length;
    }
  }
  return null;
}

/** Longest side an SVG is rasterized to: sharp in print at logo sizes. */
const SVG_RASTER_PX = 3000;

/** WEBP, AVIF or SVG — formats the PDF can't embed, converted to PNG on upload. */
function convertibleFormat(bytes: Uint8Array): 'webp' | 'avif' | 'svg' | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 12 && b.toString('ascii', 4, 8) === 'ftyp' && /^avi[fs]$/.test(b.toString('ascii', 8, 12))) return 'avif';
  const head = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(head)) return 'svg';
  return null;
}

/** WEBP/AVIF become a lossless PNG (transparency kept; first frame if animated);
 *  an SVG is rasterized with its longest side at SVG_RASTER_PX. */
async function toPng(bytes: Uint8Array, format: 'webp' | 'avif' | 'svg'): Promise<Uint8Array> {
  try {
    if (format !== 'svg') return new Uint8Array(await sharp(bytes).png().toBuffer());
    const meta = await sharp(bytes).metadata();
    const longest = Math.max(meta.width ?? 0, meta.height ?? 0) || 300;
    const density = Math.min(72 * (SVG_RASTER_PX / longest), 50_000);
    return new Uint8Array(await sharp(bytes, { density }).png().toBuffer());
  } catch {
    throw new UserError(`não foi possível ler a imagem ${format.toUpperCase()}`);
  }
}

export interface AssetView {
  id: string;
  kind: 'image' | 'pdf_background';
  mime: string;
  originalName: string | null;
  width: number;
  height: number;
  sizeBytes: number;
  uploadedAt: string;
  /** Recommendation of design §6.2 for images used as a background. */
  lowResolution: boolean;
}

export interface AssetRow {
  id: string;
  kind: 'image' | 'pdf_background';
  mime: string;
  original_name: string | null;
  storage_path: string;
  width_px: number;
  height_px: number;
  size_bytes: string | number;
  uploaded_at: Date | string;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));

export function assetView(row: AssetRow): AssetView {
  return {
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    originalName: row.original_name,
    width: Number(row.width_px),
    height: Number(row.height_px),
    sizeBytes: Number(row.size_bytes),
    uploadedAt: iso(row.uploaded_at),
    // A4 at 300 dpi = 3508 × 2480 px
    lowResolution: row.kind === 'image' && Math.max(Number(row.width_px), Number(row.height_px)) < 3508,
  };
}

const ASSET_COLUMNS = `id, kind, mime, original_name, storage_path, width_px::float8 as width_px,
  height_px::float8 as height_px, size_bytes, uploaded_at`;

export async function uploadAsset(db: Db, store: FileStore, user: Actor | null, file: { name: string; bytes: Uint8Array }): Promise<{ asset: AssetView; created: boolean }> {
  if (file.bytes.length === 0) throw new UserError('o arquivo está vazio');
  if (file.bytes.length > MAX_ASSET_BYTES) throw new UserError('arquivo maior que 15 MB');

  let kind: 'image' | 'pdf_background';
  let mime: string;
  let width: number;
  let height: number;
  let stored: Uint8Array;
  const convertible = convertibleFormat(file.bytes);
  const bytes = convertible ? await toPng(file.bytes, convertible) : file.bytes;
  const image = imageSize(bytes);
  if (image) {
    if (image.width === 0 || image.height === 0) throw new UserError('imagem sem dimensões');
    ({ mime, width, height } = image);
    kind = 'image';
    stored = bytes;
  } else if (Buffer.from(file.bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
    let source: PDFDocument;
    try {
      source = await PDFDocument.load(file.bytes);
    } catch (err) {
      if (err instanceof EncryptedPDFError) throw new UserError('o PDF está protegido; envie uma versão sem senha');
      throw new UserError('não foi possível ler o PDF');
    }
    if (source.getPageCount() === 0) throw new UserError('o PDF não tem páginas');
    // keep only the first page (design §6.2)
    const single = await PDFDocument.create();
    const [page] = await single.copyPages(source, [0]);
    single.addPage(page);
    stored = await single.save();
    const box = page.getMediaBox();
    kind = 'pdf_background';
    mime = 'application/pdf';
    width = box.width;
    height = box.height;
  } else {
    throw new UserError('envie uma imagem (PNG, JPG, WEBP, AVIF ou SVG) ou um PDF');
  }

  const sha256 = createHash('sha256').update(stored).digest('hex');
  const [existing] = await db.query<AssetRow>(`select ${ASSET_COLUMNS} from public.template_assets where sha256 = $1`, [sha256]);
  if (existing) return { asset: assetView(existing), created: false };

  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'pdf';
  const storagePath = `${kind === 'image' ? 'images' : 'backgrounds'}/${sha256}.${ext}`;
  await store.put(storagePath, stored, mime);
  // best effort: if it fails here, the first request makes it
  if (kind === 'image') await storeThumbnail(store, storagePath, stored).catch(() => undefined);
  const row = await db.tx(async (tx) => {
    const [inserted] = await tx.query<AssetRow>(
      `insert into public.template_assets (kind, storage_path, mime, original_name, width_px, height_px, size_bytes, sha256, uploaded_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (sha256) do nothing
       returning ${ASSET_COLUMNS}`,
      [kind, storagePath, mime, file.name.slice(0, 200), width, height, stored.length, sha256, user?.id ?? null]
    );
    if (inserted) await audit(tx, user, 'template_asset.upload', 'template_asset', inserted.id, { name: file.name, kind, sizeBytes: stored.length });
    return inserted;
  });
  if (!row) {
    // sent twice at the same time: the other request created it
    const [again] = await db.query<AssetRow>(`select ${ASSET_COLUMNS} from public.template_assets where sha256 = $1`, [sha256]);
    return { asset: assetView(again), created: false };
  }
  return { asset: assetView(row), created: true };
}

export async function getAsset(db: Db, id: string): Promise<AssetView & { storagePath: string }> {
  const [row] = await db.query<AssetRow>(`select ${ASSET_COLUMNS} from public.template_assets where id = $1`, [id]);
  if (!row) throw new UserError('imagem não encontrada', 404, 'not_found');
  return { ...assetView(row), storagePath: row.storage_path };
}

export async function listAssets(db: Db): Promise<AssetView[]> {
  const rows = await db.query<AssetRow>(`select ${ASSET_COLUMNS} from public.template_assets order by uploaded_at desc limit 500`);
  return rows.map(assetView);
}

export async function assetUrl(db: Db, store: FileStore, id: string): Promise<{ url: string; expiresIn: number }> {
  const asset = await getAsset(db, id);
  const name = asset.originalName ?? asset.storagePath.split('/').pop()!;
  return { url: await store.signedUrl(asset.storagePath, SIGNED_URL_SECONDS, name), expiresIn: SIGNED_URL_SECONDS };
}

// ---------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------

export interface FontView {
  id: string;
  family: string;
  source: 'builtin' | 'uploaded';
  active: boolean;
  variants: Record<FontVariant, boolean>;
  /** Templates whose draft or published version uses the family. */
  usedBy: number;
}

interface FontRow {
  id: string;
  family: string;
  source: 'builtin' | 'uploaded';
  active: boolean;
  regular_path: string;
  bold_path: string | null;
  italic_path: string | null;
  bold_italic_path: string | null;
  used_by: number;
}

const FONT_SELECT = `
  select f.id, f.family, f.source, f.active, f.regular_path, f.bold_path, f.italic_path, f.bold_italic_path,
         (select count(*)::int from public.templates t
           where jsonb_path_exists(t.draft_document, '$.**.fontFamily ? (@ == $f)', jsonb_build_object('f', f.family))
              or exists (select 1 from public.template_versions v
                          where v.template_id = t.id
                            and jsonb_path_exists(v.document, '$.**.fontFamily ? (@ == $f)', jsonb_build_object('f', f.family)))
         ) as used_by
    from public.fonts f`;

function fontView(row: FontRow): FontView {
  return {
    id: row.id,
    family: row.family,
    source: row.source,
    active: row.active,
    variants: Object.fromEntries(FONT_VARIANTS.map((v) => [v, Boolean(row[VARIANT_COLUMNS[v] as keyof FontRow])])) as Record<FontVariant, boolean>,
    usedBy: row.used_by,
  };
}

export async function listFonts(db: Db, { includeInactive = false } = {}): Promise<FontView[]> {
  const rows = await db.query<FontRow>(`${FONT_SELECT} ${includeInactive ? '' : 'where f.active'} order by lower(f.family)`);
  return rows.map(fontView);
}

async function getFontRow(db: Db, id: string): Promise<FontRow> {
  const [row] = await db.query<FontRow>(`${FONT_SELECT} where f.id = $1`, [id]);
  if (!row) throw new UserError('fonte não encontrada', 404, 'not_found');
  return row;
}

/** TrueType/OpenType that fontkit can read; returns the extension. */
export function checkFontFile(bytes: Uint8Array, label: string): 'ttf' | 'otf' {
  const head = Buffer.from(bytes.subarray(0, 4));
  const tag = head.toString('latin1');
  let ext: 'ttf' | 'otf';
  if (head.readUInt32BE(0) === 0x00010000 || tag === 'true') ext = 'ttf';
  else if (tag === 'OTTO') ext = 'otf';
  else throw new UserError(`${label}: envie um arquivo .ttf ou .otf (WOFF e coleções .ttc não são aceitos)`);
  try {
    const font = fontkit.create(Buffer.from(bytes)) as unknown as { unitsPerEm: number; numGlyphs: number };
    if (!font.unitsPerEm || !font.numGlyphs) throw new Error('vazia');
  } catch {
    throw new UserError(`${label}: o arquivo não é uma fonte válida`);
  }
  return ext;
}

const VARIANT_LABELS: Record<FontVariant, string> = {
  regular: 'regular',
  bold: 'negrito',
  italic: 'itálico',
  boldItalic: 'negrito itálico',
};

/** New family (design §10): regular required; bold/italic/boldItalic optional. */
export async function uploadFont(
  db: Db,
  store: FileStore,
  user: AuthUser,
  familyInput: unknown,
  files: Partial<Record<FontVariant, Uint8Array>>
): Promise<FontView> {
  const family = typeof familyInput === 'string' ? tidy(familyInput) : '';
  if (family.length < 2 || family.length > 80) throw new UserError('informe o nome da família (2 a 80 caracteres)', 422, 'invalid_field');
  if (!files.regular) throw new UserError('envie o arquivo da variação regular', 422, 'invalid_field');
  // design §16 risk: the uploader answers for the license; recorded in the audit
  return saveFont(db, store, user, family, files, 'font.upload', {});
}

/**
 * A family from the Google Fonts catalog (googleFonts.ts): its files are
 * downloaded by the API and kept like an uploaded font.
 */
export async function importGoogleFont(db: Db, store: FileStore, user: AuthUser, google: GoogleFonts | null, body: unknown): Promise<FontView> {
  if (!google) throw new UserError('a busca no Google Fonts não está configurada (GOOGLE_FONTS_API_KEY no backend/.env)', 503, 'not_configured');
  const name = typeof (body as { family?: unknown } | null)?.family === 'string' ? tidy((body as { family: string }).family) : '';
  if (!name) throw new UserError('informe a família', 422, 'invalid_field');
  await checkFamilyFree(db, name);
  const { family, files } = await google.files(name);
  return saveFont(db, store, user, family, files, 'font.import', { source: 'google_fonts' });
}

async function checkFamilyFree(db: Db, family: string): Promise<void> {
  const [taken] = await db.query('select 1 from public.fonts where lower(family) = lower($1)', [family]);
  if (taken) throw new UserError(`já existe a fonte "${family}"`, 409, 'duplicate');
}

/** Families already registered (lowercase), to mark the catalog's results. */
export async function registeredFamilies(db: Db): Promise<Set<string>> {
  const rows = await db.query<{ family: string }>('select lower(family) as family from public.fonts');
  return new Set(rows.map((r) => r.family));
}

async function saveFont(
  db: Db,
  store: FileStore,
  user: AuthUser,
  family: string,
  files: Partial<Record<FontVariant, Uint8Array>>,
  action: 'font.upload' | 'font.import',
  details: Record<string, unknown>
): Promise<FontView> {
  await checkFamilyFree(db, family);

  const exts = {} as Partial<Record<FontVariant, 'ttf' | 'otf'>>;
  for (const variant of FONT_VARIANTS) {
    const bytes = files[variant];
    if (bytes) exts[variant] = checkFontFile(bytes, VARIANT_LABELS[variant]);
  }

  const id = randomUUID();
  const paths = {} as Partial<Record<FontVariant, string>>;
  for (const variant of FONT_VARIANTS) {
    const bytes = files[variant];
    if (!bytes) continue;
    const ext = exts[variant]!;
    paths[variant] = `fonts/uploaded/${id}/${variant}.${ext}`;
    await store.put(paths[variant]!, bytes, ext === 'otf' ? 'font/otf' : 'font/ttf');
  }
  await db.tx(async (tx) => {
    await tx.query(
      `insert into public.fonts (id, family, source, regular_path, bold_path, italic_path, bold_italic_path, uploaded_by)
       values ($1, $2, 'uploaded', $3, $4, $5, $6, $7)`,
      [id, family, paths.regular, paths.bold ?? null, paths.italic ?? null, paths.boldItalic ?? null, user.id]
    );
    await audit(tx, user, action, 'font', id, { family, variants: Object.keys(paths), ...details });
  });
  return fontView(await getFontRow(db, id));
}

/** Fonts are never deleted (templates may use them): only (de)activated. */
export async function setFontActive(db: Db, user: AuthUser, id: string, body: unknown): Promise<FontView> {
  const active = (body as { active?: unknown })?.active;
  if (typeof active !== 'boolean') throw new UserError('envie "active": true ou false', 422, 'invalid_field');
  const row = await getFontRow(db, id);
  if (row.active !== active) {
    await db.tx(async (tx) => {
      await tx.query('update public.fonts set active = $2 where id = $1', [id, active]);
      await audit(tx, user, active ? 'font.activate' : 'font.deactivate', 'font', id, { family: row.family });
    });
  }
  return fontView(await getFontRow(db, id));
}

/**
 * Bytes of one variant (the editor measures with fontkit and shows with
 * FontFace, from the same file the PDF embeds).
 */
export async function fontFile(db: Db, store: FileStore, id: string, variant: string): Promise<{ bytes: Uint8Array; mime: string }> {
  if (!(FONT_VARIANTS as readonly string[]).includes(variant)) throw new UserError('variação não encontrada', 404, 'not_found');
  const row = await getFontRow(db, id);
  const storagePath = row[VARIANT_COLUMNS[variant as FontVariant] as keyof FontRow] as string | null;
  if (!storagePath) throw new UserError(`a fonte "${row.family}" não tem a variação ${VARIANT_LABELS[variant as FontVariant]}`, 404, 'not_found');
  const bytes = await readFontFile(store, row.source, storagePath);
  return { bytes, mime: storagePath.endsWith('.otf') ? 'font/otf' : 'font/ttf' };
}

/** Bytes of an image or PDF background (the editor draws it). */
// ---------------------------------------------------------------------
// Thumbnails
// ---------------------------------------------------------------------

/** Longest side of a thumbnail (px): sharp on a 2× screen at the library's card size. */
export const THUMBNAIL_PX = 320;

/** Where an image's thumbnail is kept: thumbs/{sha256}.webp (assets never change, so neither does it). */
const thumbnailPath = (storagePath: string) => storagePath.replace(/^images\//, 'thumbs/').replace(/\.[^./]+$/, '.webp');

async function makeThumbnail(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(bytes).resize({ width: THUMBNAIL_PX, height: THUMBNAIL_PX, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, alphaQuality: 90 }).toBuffer()
  );
}

/** Creates and stores the thumbnail of an image; returns it. */
async function storeThumbnail(store: FileStore, storagePath: string, original?: Uint8Array): Promise<Uint8Array> {
  const thumb = await makeThumbnail(original ?? (await store.get(storagePath)));
  await store.put(thumbnailPath(storagePath), thumb, 'image/webp');
  return thumb;
}

/**
 * Small copy (WEBP, longest side THUMBNAIL_PX) of an image, for lists such
 * as the logo library: a few KB instead of the original's MB. Made on upload;
 * images sent before it existed get theirs on the first request.
 */
export async function assetThumbnail(db: Db, store: FileStore, id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const asset = await getAsset(db, id);
  if (asset.kind !== 'image') throw new UserError('só imagens têm miniatura', 400, 'no_thumbnail');
  let bytes: Uint8Array;
  try {
    bytes = await store.get(thumbnailPath(asset.storagePath));
  } catch {
    bytes = await storeThumbnail(store, asset.storagePath);
  }
  return { bytes, mime: 'image/webp' };
}

export async function assetFile(db: Db, store: FileStore, id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const asset = await getAsset(db, id);
  return { bytes: await store.get(asset.storagePath), mime: asset.mime };
}

/** Signed links to the font files (the editor loads them with FontFace). */
export async function fontFiles(db: Db, store: FileStore, id: string): Promise<Partial<Record<FontVariant, string>>> {
  const row = await getFontRow(db, id);
  const links: Partial<Record<FontVariant, string>> = {};
  for (const variant of FONT_VARIANTS) {
    const storagePath = row[VARIANT_COLUMNS[variant] as keyof FontRow] as string | null;
    if (storagePath) links[variant] = await store.signedUrl(storagePath, SIGNED_URL_SECONDS, storagePath.split('/').pop()!);
  }
  return links;
}
