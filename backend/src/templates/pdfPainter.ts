// templates/pdfPainter.ts
// Draws the engine's draw list into a pdf-lib document. It decides nothing
// about layout: every position comes from the engine.
//
// Fonts and images are embedded ONCE per document (PdfEmbeds), so a batch
// with 200 certificates carries one copy of the background and of each
// font (design §5.3).
//
// Coordinates: the engine works with the origin at the top-left and y down;
// PDF has the origin at the bottom-left and y up. Every operation is drawn
// inside `q … Q` with the matrix flip(page) · op.matrix; text and images,
// which would come out mirrored in a y-down space, get a local flip.

import {
  LineCapStyle,
  PDFDocument,
  PDFPage,
  appendBezierCurve,
  clip,
  closePath,
  concatTransformationMatrix,
  endPath,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type Color,
  PDFEmbeddedPage,
  type PDFFont,
  type PDFImage,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {
  fontKey,
  multiply,
  pathData,
  roundedRectPath,
  type ClipShape,
  type DrawOp,
  type Matrix,
  type PageLayout,
  type PathCommand,
  type Stroke,
} from '@certificados/template-engine';
import type { TemplateResources } from './resources';

function hexColor(hex: string): Color {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function dashOf(stroke: Stroke): number[] | undefined {
  if (stroke.style === 'dashed') return [stroke.width * 3, stroke.width * 2];
  if (stroke.style === 'dotted') return [stroke.width, stroke.width * 1.5];
  return undefined;
}

/** Fonts/images already embedded in one document. */
export class PdfEmbeds {
  private readonly fonts = new Map<string, Promise<PDFFont>>();
  private readonly images = new Map<string, Promise<PDFImage | PDFEmbeddedPage>>();

  constructor(
    readonly pdf: PDFDocument,
    private readonly resources: TemplateResources
  ) {
    pdf.registerFontkit(fontkit);
  }

  font(op: Extract<DrawOp, { kind: 'text' }>): Promise<PDFFont> | null {
    const key = fontKey(op.font);
    let font = this.fonts.get(key);
    if (!font) {
      const bytes = this.resources.fontBytes(op.font);
      if (!bytes) return null;
      font = this.pdf.embedFont(bytes, { subset: true });
      this.fonts.set(key, font);
    }
    return font;
  }

  image(assetId: string): Promise<PDFImage | PDFEmbeddedPage> | null {
    let image = this.images.get(assetId);
    if (!image) {
      const file = this.resources.assetFile(assetId);
      if (!file) return null;
      if (file.kind === 'pdf_background') {
        // pdf-lib's default box assumes the mediabox starts at (0, 0); the
        // old template.pdf starts at y = 8.58, which shifted the art up.
        // Pass the real mediabox.
        image = PDFDocument.load(file.bytes, { ignoreEncryption: true }).then((source) => {
          const page = source.getPage(0);
          const box = page.getMediaBox();
          return this.pdf.embedPage(page, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
        });
      } else if (file.mime === 'image/png') {
        image = this.pdf.embedPng(file.bytes);
      } else {
        image = this.pdf.embedJpg(file.bytes);
      }
      this.images.set(assetId, image);
    }
    return image;
  }
}

/** Path operators (already in PDF page space). */
function pathOperators(commands: PathCommand[]) {
  return commands.map((c) =>
    c.op === 'M' ? moveTo(c.x, c.y) : c.op === 'L' ? lineTo(c.x, c.y) : c.op === 'C' ? appendBezierCurve(c.x1, c.y1, c.x2, c.y2, c.x, c.y) : closePath()
  );
}

/**
 * The clipping areas around an operation (Recortar conteúdo, rounded
 * images): each one's outline taken to PDF page space (an affine transform
 * of a Bézier is exact) and intersected, inside a `q … Q` the caller closes.
 */
function enterClips(page: PDFPage, clips: ClipShape[], pageHeight: number): void {
  page.pushOperators(pushGraphicsState());
  for (const area of clips) {
    const m: Matrix = multiply([1, 0, 0, -1, 0, pageHeight], area.matrix);
    page.pushOperators(...pathOperators(roundedRectPath(area, area.radius, m)), clip(), endPath());
  }
}

async function drawOp(page: PDFPage, op: DrawOp, pageHeight: number, embeds: PdfEmbeds): Promise<void> {
  if (op.clips?.length) {
    enterClips(page, op.clips, pageHeight);
    await drawShape(page, op, pageHeight, embeds);
    page.pushOperators(popGraphicsState());
    return;
  }
  await drawShape(page, op, pageHeight, embeds);
}

async function drawShape(page: PDFPage, op: DrawOp, pageHeight: number, embeds: PdfEmbeds): Promise<void> {
  const m: Matrix = multiply([1, 0, 0, -1, 0, pageHeight], op.matrix);
  const enter = () => page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m));
  const leave = () => page.pushOperators(popGraphicsState());

  switch (op.kind) {
    case 'text': {
      if (op.text.trim() === '') return;
      const fontPromise = embeds.font(op);
      if (!fontPromise) return;
      const font = await fontPromise;
      enter();
      page.pushOperators(concatTransformationMatrix(1, 0, 0, -1, op.x, op.y));
      page.drawText(op.text, { x: 0, y: 0, size: op.size, font, color: hexColor(op.color), opacity: op.opacity });
      leave();
      return;
    }
    case 'line':
      enter();
      page.drawLine({
        start: { x: op.x1, y: op.y1 },
        end: { x: op.x2, y: op.y2 },
        thickness: op.stroke.width,
        color: hexColor(op.stroke.color),
        opacity: op.opacity * op.stroke.opacity,
        dashArray: dashOf(op.stroke),
        lineCap: op.stroke.style === 'dotted' ? LineCapStyle.Round : undefined,
      });
      leave();
      return;
    case 'rect':
      enter();
      if (op.radius) {
        // rounded: drawSvgPath flips y itself (SVG is y-down), so feed it -y (as the polygons)
        const outline = roundedRectPath({ x: op.x, y: op.y, width: op.width, height: op.height }, op.radius, [1, 0, 0, -1, 0, 0]);
        page.drawSvgPath(pathData(outline), {
          x: 0,
          y: 0,
          ...(op.fill ? { color: hexColor(op.fill.color), opacity: op.opacity * op.fill.opacity } : {}),
          ...(op.stroke
            ? {
                borderColor: hexColor(op.stroke.color),
                borderWidth: op.stroke.width,
                borderOpacity: op.opacity * op.stroke.opacity,
                borderDashArray: dashOf(op.stroke),
              }
            : {}),
        });
        leave();
        return;
      }
      page.drawRectangle({
        x: op.x,
        y: op.y,
        width: op.width,
        height: op.height,
        ...(op.fill ? { color: hexColor(op.fill.color), opacity: op.opacity * op.fill.opacity } : {}),
        ...(op.stroke
          ? {
              borderColor: hexColor(op.stroke.color),
              borderWidth: op.stroke.width,
              borderOpacity: op.opacity * op.stroke.opacity,
              borderDashArray: dashOf(op.stroke),
            }
          : { borderWidth: 0 }),
      });
      leave();
      return;
    case 'ellipse':
      enter();
      page.drawEllipse({
        x: op.cx,
        y: op.cy,
        xScale: op.rx,
        yScale: op.ry,
        ...(op.fill ? { color: hexColor(op.fill.color), opacity: op.opacity * op.fill.opacity } : {}),
        ...(op.stroke
          ? {
              borderColor: hexColor(op.stroke.color),
              borderWidth: op.stroke.width,
              borderOpacity: op.opacity * op.stroke.opacity,
              borderDashArray: dashOf(op.stroke),
            }
          : { borderWidth: 0 }),
      });
      leave();
      return;
    case 'polygon': {
      // drawSvgPath flips y itself (SVG is y-down): feed it -y so the two flips cancel.
      const path = op.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${-y}`).join(' ') + ' Z';
      enter();
      page.drawSvgPath(path, {
        x: 0,
        y: 0,
        ...(op.fill ? { color: hexColor(op.fill.color), opacity: op.opacity * op.fill.opacity } : {}),
        ...(op.stroke
          ? {
              borderColor: hexColor(op.stroke.color),
              borderWidth: op.stroke.width,
              borderOpacity: op.opacity * op.stroke.opacity,
              borderDashArray: dashOf(op.stroke),
            }
          : {}),
      });
      leave();
      return;
    }
    case 'image': {
      const imagePromise = embeds.image(op.assetId);
      if (!imagePromise) return;
      const image = await imagePromise;
      enter();
      if (op.clip) page.pushOperators(rectangle(op.clip.x, op.clip.y, op.clip.width, op.clip.height), clip(), endPath());
      page.pushOperators(concatTransformationMatrix(1, 0, 0, -1, op.x, op.y + op.height));
      const box = { x: 0, y: 0, width: op.width, height: op.height, opacity: op.opacity };
      if (image instanceof PDFEmbeddedPage) page.drawPage(image, box);
      else page.drawImage(image as PDFImage, box);
      leave();
      return;
    }
  }
}

/** Appends the laid out pages to the document. */
export async function paintPages(embeds: PdfEmbeds, pages: PageLayout[]): Promise<void> {
  for (const layout of pages) {
    const page = embeds.pdf.addPage([layout.width, layout.height]);
    for (const op of layout.ops) await drawOp(page, op, layout.height, embeds);
  }
}
