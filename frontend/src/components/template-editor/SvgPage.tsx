"use client";

// SVG painter (docs/templates/design.md §5.1): draws the engine's draw list.
// Like the PDF painter it decides nothing — every position comes from the
// engine. Text is drawn as the glyph outlines of the same font files the
// PDF embeds (advance widths, no kerning, like pdf-lib), so the screen and
// the PDF show the same glyphs in the same places.
//
// Opacity is applied to fill and stroke separately (as the PDF painter
// does), not to a group.

import { Fragment, useId, type ReactNode } from "react";
import { pathData, roundedRectPath, type ClipShape, type DrawOp, type Fill, type Matrix, type PageLayout, type Stroke } from "@certificados/template-engine";
import { resources } from "./resources";
import { useResourcesVersion } from "./useLayout";

const m = (matrix: Matrix) => `matrix(${matrix.join(" ")})`;

function dash(stroke: Stroke): string | undefined {
  if (stroke.style === "dashed") return `${stroke.width * 3} ${stroke.width * 2}`;
  if (stroke.style === "dotted") return `${stroke.width} ${stroke.width * 1.5}`;
  return undefined;
}

function paint(fill: Fill | null, stroke: Stroke | null, opacity: number) {
  return {
    fill: fill ? fill.color : "none",
    fillOpacity: fill ? fill.opacity * opacity : undefined,
    stroke: stroke ? stroke.color : undefined,
    strokeOpacity: stroke ? stroke.opacity * opacity : undefined,
    strokeWidth: stroke ? stroke.width : undefined,
    strokeDasharray: stroke ? dash(stroke) : undefined,
    strokeLinecap: stroke?.style === "dotted" ? ("round" as const) : undefined,
  };
}

function Op({ op, clipId }: { op: DrawOp; clipId: string }): ReactNode {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  switch (op.kind) {
    case "text": {
      if (op.text.trim() === "") return null;
      const path = resources.textPath(op.font, op.text);
      if (!path) return null;
      const s = op.size / path.unitsPerEm;
      return (
        <path
          d={path.d}
          transform={`${m(op.matrix)} translate(${op.x} ${op.y}) scale(${s} ${-s})`}
          fill={op.color}
          fillOpacity={op.opacity}
        />
      );
    }
    case "line":
      return (
        <line
          transform={m(op.matrix)}
          x1={op.x1}
          y1={op.y1}
          x2={op.x2}
          y2={op.y2}
          {...paint(null, op.stroke, op.opacity)}
        />
      );
    case "rect":
      return <rect transform={m(op.matrix)} x={op.x} y={op.y} width={op.width} height={op.height} rx={op.radius} ry={op.radius} {...paint(op.fill, op.stroke, op.opacity)} />;
    case "ellipse":
      return <ellipse transform={m(op.matrix)} cx={op.cx} cy={op.cy} rx={op.rx} ry={op.ry} {...paint(op.fill, op.stroke, op.opacity)} />;
    case "polygon":
      return <polygon transform={m(op.matrix)} points={op.points.map((p) => p.join(",")).join(" ")} {...paint(op.fill, op.stroke, op.opacity)} />;
    case "image": {
      const asset = resources.asset(op.assetId);
      if (!asset?.url) {
        return (
          <g transform={m(op.matrix)}>
            <rect x={op.x} y={op.y} width={op.width} height={op.height} fill="#eceeeb" opacity={0.6} />
          </g>
        );
      }
      return (
        <g transform={m(op.matrix)}>
          {op.clip && (
            <clipPath id={clipId}>
              <rect x={op.clip.x} y={op.clip.y} width={op.clip.width} height={op.clip.height} />
            </clipPath>
          )}
          <image
            href={asset.url}
            x={op.x}
            y={op.y}
            width={op.width}
            height={op.height}
            preserveAspectRatio="none"
            opacity={op.opacity}
            clipPath={op.clip ? `url(#${clipId})` : undefined}
          />
        </g>
      );
    }
  }
}

/**
 * The clipping areas of the page (Recortar conteúdo, rounded images), each
 * defined once: many operations share one (every line of a clipped text).
 */
function clipAreas(layout: PageLayout): Map<string, { key: string; clip: ClipShape }> {
  const areas = new Map<string, { key: string; clip: ClipShape }>();
  for (const op of layout.ops) for (const clip of op.clips ?? []) if (!areas.has(clip.id)) areas.set(clip.id, { key: `k${areas.size}`, clip });
  return areas;
}

/** The page drawn in its own units (points); the caller sizes the <svg>. */
export function PageDrawing({ layout, hidden }: { layout: PageLayout; hidden?: string | null }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  useResourcesVersion();
  const prefix = useId().replace(/:/g, "");
  const areas = clipAreas(layout);
  return (
    <>
      <rect x={0} y={0} width={layout.width} height={layout.height} fill="#ffffff" />
      {areas.size > 0 && (
        <defs>
          {[...areas.values()].map(({ key, clip }) => (
            <clipPath key={key} id={`${prefix}${key}`} clipPathUnits="userSpaceOnUse">
              <path d={pathData(roundedRectPath(clip, clip.radius, clip.matrix))} />
            </clipPath>
          ))}
        </defs>
      )}
      {layout.ops.map((op, i) => {
        if (op.elementId === hidden) return null;
        // nested: each box around (group, text, rounded image) cuts what is inside it
        const drawn = (op.clips ?? []).reduceRight<ReactNode>(
          (inner, clip) => <g clipPath={`url(#${prefix}${areas.get(clip.id)!.key})`}>{inner}</g>,
          <Op op={op} clipId={`${prefix}c${i}`} />
        );
        return <Fragment key={i}>{drawn}</Fragment>;
      })}
    </>
  );
}

/** A standalone small drawing (pages panel, template list). */
export function PageThumbnail({ layout, width }: { layout: PageLayout; width: number }) {
  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      width={width}
      height={(width * layout.height) / layout.width}
      className="block rounded border border-ink-200 bg-white"
      aria-hidden
    >
      <PageDrawing layout={layout} />
    </svg>
  );
}
