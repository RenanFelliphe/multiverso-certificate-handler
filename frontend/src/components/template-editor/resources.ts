// What the editor needs to lay out and draw a document, loaded from the
// API with the same files the PDF uses (docs/templates/design.md §5.1):
//
//   - fonts: measured by fontkit (the same library the API measures with,
//     so line breaks match) and drawn as glyph outlines from those same
//     files — the screen shows exactly the glyphs and advances of the PDF.
//     Each variant is also registered as a FontFace for the in-place text
//     editor and the font picker previews;
//   - assets: images become object URLs; a PDF background is rasterized by
//     pdf.js into an image.
//
// Loads are cached for the whole session and announced to subscribers
// (the canvas lays out again when a font or image arrives).

import fontkit from "@pdf-lib/fontkit";
import {
  FONT_VARIANTS,
  fontKey,
  fontkitMetrics,
  type AssetInfo,
  type FontMetrics,
  type FontProvider,
  type FontRef,
  type FontVariant,
} from "@certificados/template-engine";
import { assetBytes, fontBytes, getAsset, listFonts, type AssetView, type FontView } from "@/lib/templates";

type FontkitFont = ReturnType<typeof fontkit.create>;

interface LoadedFont {
  font: FontkitFont;
  metrics: FontMetrics;
}

export interface LoadedAsset {
  info: AssetInfo;
  /** Object URL drawn by the SVG (null while loading or when it failed). */
  url: string | null;
  view: AssetView | null;
  error: string | null;
}

/** CSS family name of a template font (FontFace), apart from the app's own fonts. */
export const cssFamily = (family: string) => `tpl ${family}`;

const VARIANT_FACE: Record<FontVariant, { weight: string; style: string }> = {
  regular: { weight: "400", style: "normal" },
  bold: { weight: "700", style: "normal" },
  italic: { weight: "400", style: "italic" },
  boldItalic: { weight: "700", style: "italic" },
};

class Resources {
  private families: Promise<FontView[]> | null = null;
  private fontList: FontView[] = [];
  private readonly fonts = new Map<string, LoadedFont | "loading" | "missing">();
  private readonly assets = new Map<string, LoadedAsset>();
  private readonly listeners = new Set<() => void>();
  /** Bumped on every arrival; part of the layout's memo key. */
  version = 0;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    this.version += 1;
    for (const fn of this.listeners) fn();
  }

  // Fonts ------------------------------------------------------------

  /** Every registered family (inactive too: a template may still use one). */
  loadFamilies(force = false): Promise<FontView[]> {
    if (!this.families || force) {
      this.families = listFonts(true).then((list) => {
        this.fontList = list;
        this.changed();
        return list;
      });
      this.families.catch(() => {
        this.families = null;
      });
    }
    return this.families;
  }

  get fontFamilies(): FontView[] {
    return this.fontList;
  }

  familyOf(name: string): FontView | undefined {
    const key = name.toLowerCase();
    return this.fontList.find((f) => f.family.toLowerCase() === key);
  }

  /** Starts loading the fonts (no-op for loaded ones). */
  async ensureFonts(refs: FontRef[]): Promise<void> {
    const families = await this.loadFamilies();
    await Promise.all(
      refs.map(async (ref) => {
        const key = fontKey(ref);
        if (this.fonts.has(key)) return;
        const family = families.find((f) => f.family.toLowerCase() === ref.family.toLowerCase());
        if (!family || !family.variants[ref.variant]) {
          this.fonts.set(key, "missing");
          return;
        }
        this.fonts.set(key, "loading");
        try {
          const buffer = await fontBytes(family.id, ref.variant);
          const font = fontkit.create(new Uint8Array(buffer));
          this.fonts.set(key, { font, metrics: fontkitMetrics(font as unknown as Parameters<typeof fontkitMetrics>[0]) });
          try {
            const face = new FontFace(cssFamily(ref.family), buffer, VARIANT_FACE[ref.variant]);
            await face.load();
            document.fonts.add(face);
          } catch {
            // the canvas draws outlines; only the text editor would fall back
          }
        } catch {
          this.fonts.delete(key);
        }
        this.changed();
      })
    );
  }

  /** Loads every variant of a family (font picker preview, text editor). */
  ensureFamily(family: string): Promise<void> {
    return this.ensureFonts(FONT_VARIANTS.map((variant) => ({ family, variant })));
  }

  provider: FontProvider = {
    get: (ref) => {
      const hit = this.fonts.get(fontKey(ref));
      return hit && typeof hit === "object" ? hit.metrics : null;
    },
  };

  /** Fonts still being fetched (the canvas says "carregando fontes"). */
  get loadingFonts(): boolean {
    for (const v of this.fonts.values()) if (v === "loading") return true;
    return false;
  }

  private readonly glyphCache = new Map<string, string>();

  /**
   * SVG path (font units, y up, origin at the baseline start) of `text`,
   * glyph by glyph with the advances pdf-lib uses (no kerning).
   */
  textPath(ref: FontRef, text: string): { d: string; unitsPerEm: number } | null {
    const hit = this.fonts.get(fontKey(ref));
    if (!hit || typeof hit !== "object") return null;
    const key = `${fontKey(ref)}\u0000${text}`;
    let d = this.glyphCache.get(key);
    if (d === undefined) {
      const run = hit.font.layout(text);
      let x = 0;
      const parts: string[] = [];
      for (const glyph of run.glyphs) {
        const svg = glyph.path.toSVG();
        if (svg) parts.push(translatePath(svg, x));
        x += glyph.advanceWidth;
      }
      d = parts.join(" ");
      if (this.glyphCache.size > 5000) this.glyphCache.clear();
      this.glyphCache.set(key, d);
    }
    return { d, unitsPerEm: hit.font.unitsPerEm };
  }

  // Assets -----------------------------------------------------------

  asset(id: string): LoadedAsset | null {
    return this.assets.get(id) ?? null;
  }

  assetInfo = (id: string): AssetInfo | null => {
    const hit = this.assets.get(id);
    return hit && hit.info.width > 0 ? hit.info : null;
  };

  /** Registers an asset already known (just uploaded or listed): avoids one request. */
  remember(view: AssetView) {
    if (!this.assets.has(view.id)) {
      this.assets.set(view.id, { info: { width: view.width, height: view.height }, url: null, view, error: null });
      void this.fetchFile(view.id, view);
    }
  }

  ensureAssets(ids: string[]): void {
    for (const id of ids) {
      if (this.assets.has(id)) continue;
      this.assets.set(id, { info: { width: 0, height: 0 }, url: null, view: null, error: null });
      void (async () => {
        try {
          const view = await getAsset(id);
          this.assets.set(id, { info: { width: view.width, height: view.height }, url: null, view, error: null });
          this.changed();
          await this.fetchFile(id, view);
        } catch (err) {
          this.assets.set(id, { info: { width: 0, height: 0 }, url: null, view: null, error: (err as Error).message });
          this.changed();
        }
      })();
    }
  }

  private async fetchFile(id: string, view: AssetView) {
    try {
      const blob = await assetBytes(id);
      const url = view.kind === "pdf_background" ? await rasterizePdf(blob, view.width) : URL.createObjectURL(blob);
      this.assets.set(id, { ...this.assets.get(id)!, url });
    } catch (err) {
      this.assets.set(id, { ...this.assets.get(id)!, error: (err as Error).message });
    }
    this.changed();
  }
}

/** Shifts an SVG path horizontally by `dx` (absolute commands only, as fontkit writes them). */
function translatePath(d: string, dx: number): string {
  if (dx === 0) return d;
  // fontkit emits M/L/Q/C/Z with absolute "x y" pairs (or "x,y")
  return d.replace(/([MLQCZ])([^MLQCZ]*)/g, (_m, cmd: string, args: string) => {
    if (cmd === "Z") return "Z";
    const nums = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    for (let i = 0; i < nums.length; i += 2) nums[i] += dx;
    return cmd + nums.join(" ");
  });
}

/** First page of a PDF as a PNG object URL, ~3× the page size in points (sharp when zoomed). */
async function rasterizePdf(blob: Blob, widthPt: number): Promise<string> {
  const lib = await import("pdfjs-dist");
  lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(4, Math.max(2, 2500 / Math.max(1, widthPt || base.width)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("falha ao desenhar o PDF"))), "image/png"));
    return URL.createObjectURL(png);
  } finally {
    void doc.loadingTask.destroy();
  }
}

/** One per tab: fonts and images serve every template opened. */
export const resources = new Resources();
