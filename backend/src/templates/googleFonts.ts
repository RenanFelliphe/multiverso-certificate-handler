// templates/googleFonts.ts
// Fonts searched in the Google Fonts catalog and imported in one click
// (docs/templates/design.md §10). Google Fonts Developer API, with the key
// in GOOGLE_FONTS_API_KEY (backend only):
//
//   - the catalog (~1,700 families) is read once and kept for a day;
//   - each family's files are static TTFs with every script it supports
//     (the default answer: no `capability=VF`, whose single variable file
//     pdf-lib would embed only at its default weight);
//   - the four variants map to regular (400), 700, italic (400 italic) and
//     700italic — exact weights only: the PDF never fakes a bold;
//   - `menu` is a tiny file with just the family name's letters: the
//     search shows each name in its own font through it (proxied, so the
//     browser talks to this API only).
//
// Every family there is OFL, Apache or UFL: free to embed in a PDF.

import { FONT_VARIANTS, type FontVariant } from '@certificados/template-engine';
import { UserError } from '../errors';

const API_URL = 'https://www.googleapis.com/webfonts/v1/webfonts';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FONT_BYTES = 15 * 1024 * 1024;
const PREVIEW_CACHE = 600;

/** Google's variant name of each of the template's variants. */
export const GOOGLE_VARIANTS: Record<FontVariant, string> = {
  regular: 'regular',
  bold: '700',
  italic: 'italic',
  boldItalic: '700italic',
};

export const GOOGLE_CATEGORIES = ['sans-serif', 'serif', 'display', 'handwriting', 'monospace'] as const;
export type GoogleCategory = (typeof GOOGLE_CATEGORIES)[number];

export interface GoogleFamily {
  family: string;
  category: string;
  /** Which of the template's variants the family has. */
  variants: Record<FontVariant, boolean>;
  /** Popularity rank (0 = most used). */
  rank: number;
}

interface CatalogItem extends GoogleFamily {
  files: Partial<Record<FontVariant, string>>;
  menu: string | null;
  key: string;
}

interface ApiItem {
  family?: unknown;
  category?: unknown;
  files?: Record<string, unknown>;
  menu?: unknown;
}

export interface GoogleFonts {
  search(query: { q?: string; category?: string; offset?: number; limit?: number }): Promise<{ total: number; items: GoogleFamily[] }>;
  /** The family's TTF of each variant it has (regular always). */
  files(family: string): Promise<{ family: string; files: Partial<Record<FontVariant, Uint8Array>> }>;
  /** The family name drawn in its own font (a small TTF). */
  preview(family: string): Promise<Uint8Array>;
}

type Fetcher = (url: string) => Promise<Response>;

/** Search key: no accents, case or spacing. */
const keyOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const https = (url: string) => url.replace(/^http:\/\//, 'https://');

export function googleFonts({ apiKey, fetcher = (url) => fetch(url) }: { apiKey: string; fetcher?: Fetcher }): GoogleFonts {
  let catalog: { at: number; items: CatalogItem[] } | null = null;
  let loading: Promise<CatalogItem[]> | null = null;
  const previews = new Map<string, Uint8Array>();

  async function load(): Promise<CatalogItem[]> {
    if (catalog && Date.now() - catalog.at < CATALOG_TTL_MS) return catalog.items;
    loading ??= (async () => {
      try {
        let res: Response;
        try {
          res = await fetcher(`${API_URL}?key=${encodeURIComponent(apiKey)}&sort=popularity`);
        } catch {
          throw new UserError('não foi possível falar com o Google Fonts agora; tente de novo', 502, 'upstream');
        }
        if (!res.ok) {
          const detail = res.status === 400 || res.status === 403 ? ' (confira a GOOGLE_FONTS_API_KEY)' : '';
          throw new UserError(`o Google Fonts recusou a busca${detail}`, 502, 'upstream');
        }
        const body = (await res.json()) as { items?: ApiItem[] };
        const items = (body.items ?? []).flatMap((raw, rank): CatalogItem[] => {
          if (typeof raw.family !== 'string' || !raw.files) return [];
          const files: Partial<Record<FontVariant, string>> = {};
          for (const variant of FONT_VARIANTS) {
            const url = raw.files[GOOGLE_VARIANTS[variant]];
            if (typeof url === 'string' && url) files[variant] = https(url);
          }
          return [
            {
              family: raw.family,
              category: typeof raw.category === 'string' ? raw.category : '',
              variants: Object.fromEntries(FONT_VARIANTS.map((v) => [v, Boolean(files[v])])) as Record<FontVariant, boolean>,
              rank,
              files,
              menu: typeof raw.menu === 'string' ? https(raw.menu) : null,
              key: keyOf(raw.family),
            },
          ];
        });
        catalog = { at: Date.now(), items };
        return items;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  async function find(family: string): Promise<CatalogItem> {
    const key = keyOf(family);
    const item = key ? (await load()).find((i) => i.key === key) : undefined;
    if (!item) throw new UserError(`a fonte "${family}" não está no Google Fonts`, 404, 'not_found');
    return item;
  }

  async function download(url: string, label: string): Promise<Uint8Array> {
    let res: Response;
    try {
      res = await fetcher(url);
    } catch {
      throw new UserError(`não foi possível baixar ${label} do Google Fonts; tente de novo`, 502, 'upstream');
    }
    if (!res.ok) throw new UserError(`o Google Fonts não entregou ${label}`, 502, 'upstream');
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_FONT_BYTES) throw new UserError(`${label}: arquivo grande demais`, 422, 'too_large');
    return bytes;
  }

  return {
    async search({ q = '', category, offset = 0, limit = 30 }) {
      const items = await load();
      const key = keyOf(q);
      const hits = items.filter((i) => (!key || i.key.includes(key)) && (!category || i.category === category));
      // a name that starts with what was typed comes first, then by popularity
      if (key) hits.sort((a, b) => Number(!a.key.startsWith(key)) - Number(!b.key.startsWith(key)) || a.rank - b.rank);
      const page = hits.slice(Math.max(0, offset), Math.max(0, offset) + Math.min(100, Math.max(1, limit)));
      return { total: hits.length, items: page.map(({ family, category: c, variants, rank }) => ({ family, category: c, variants, rank })) };
    },

    async files(family) {
      const item = await find(family);
      if (!item.files.regular) {
        throw new UserError(`"${item.family}" não tem a variação regular (400), que o editor exige`, 422, 'no_regular');
      }
      const files: Partial<Record<FontVariant, Uint8Array>> = {};
      for (const variant of FONT_VARIANTS) {
        const url = item.files[variant];
        if (url) files[variant] = await download(url, `a variação ${GOOGLE_VARIANTS[variant]}`);
      }
      return { family: item.family, files };
    },

    async preview(family) {
      const item = await find(family);
      const hit = previews.get(item.key);
      if (hit) return hit;
      const bytes = await download(item.menu ?? item.files.regular ?? '', 'a prévia');
      if (previews.size >= PREVIEW_CACHE) previews.delete(previews.keys().next().value!);
      previews.set(item.key, bytes);
      return bytes;
    },
  };
}
